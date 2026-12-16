// 图像生成（桌面）：配置生图服务商 → 写提示词 → 生成图片 → 可另存。
//
// 复用共享层：generateImage / detectImageProvider / probeImageProvider /
// getImageProvider / getImageGenSettings（端点、载荷、解析、错误映射全在共享层）。
//
// 与手机的平台差异：
//   · 手机把结果写进相册；桌面写到 documents/chat-images/（媒体协议可读）并提供「另存为」；
//   · 参考图（i2i）在手机上来自相册，桌面走 media.pick，并读成 data URI 传给共享层
//     （JSON 协议要 data URI / base64；multipart 协议同时保留 imageUri 作文件附件）。
import { useEffect, useMemo, useState } from 'react';

import { useTranslation } from '../../../../src/i18n/I18nContext.js';
import {
  detectImageProvider,
  generateImage,
  probeImageProvider,
} from '../../../../src/imageGen/index.js';
import { IMAGE_PROVIDERS, getImageProvider } from '../../../../src/imageGen/providers.js';
import {
  getImageGenSettings,
  saveImageGenSettings,
} from '../../../../src/storage/settings/imageGen.js';
import { maskSecrets } from '../../../../src/storage/secrets.js';
import { markMediaWrite } from '../../../../src/storage/mediaProtection.js';
import { Alert } from '../../platform/alert.js';
import { getBridge } from '../../platform/bridge.js';
import { documentDirectory } from '../../platform/fileSystem.js';
import { mediaUrl } from '../../platform/mediaUrl.js';
import { Button, Card, Field, Row, SecretInput, Select, TextInput } from '../../settings/ui.jsx';

function mimeFromName(name) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  return 'image/jpeg';
}

function extFromRaw(raw) {
  const value = String(raw || '');
  const dataMatch = /^data:image\/([a-z0-9+.-]+);base64,/i.exec(value);
  if (dataMatch) {
    const type = dataMatch[1].toLowerCase();
    return type === 'jpeg' ? 'jpg' : type;
  }
  const urlMatch = /\.([a-z0-9]{2,5})(?:$|\?)/i.exec(value);
  if (urlMatch) return urlMatch[1].toLowerCase() === 'jpeg' ? 'jpg' : urlMatch[1].toLowerCase();
  return 'png';
}

export default function ImageGenScreen({ palette, fonts }) {
  const { t } = useTranslation();
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [prompt, setPrompt] = useState('');
  const [size, setSize] = useState('');
  const [seed, setSeed] = useState('');
  const [busy, setBusy] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [results, setResults] = useState([]);
  const [error, setError] = useState('');
  const [reference, setReference] = useState('');
  const [extraText, setExtraText] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getImageGenSettings()
      .then(value => { if (!cancelled) setSettings(value); })
      .catch(() => { if (!cancelled) setSettings({ activeProvider: '', providers: {} }); })
      .then(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const providerId = settings ? settings.activeProvider : '';
  const provider = useMemo(
    () => (providerId ? getImageProvider(providerId) : null),
    [providerId]
  );
  const config = (settings && settings.providers && settings.providers[providerId]) || {};

  // 额外参数草稿：切换服务商时从该服务商已存配置回填；切换过程中不覆盖用户输入。
  useEffect(() => {
    if (loading) return;
    const extra = config.extra;
    setExtraText(extra && Object.keys(extra).length > 0 ? JSON.stringify(extra) : '');
  }, [providerId, loading]);

  const patchProvider = patch => {
    setSettings(current => {
      if (!current) return current;
      const providerConfig = current.providers[providerId] || {};
      return {
        ...current,
        providers: {
          ...current.providers,
          [providerId]: { ...providerConfig, ...patch },
        },
      };
    });
  };

  const persist = async () => {
    if (!settings) return;
    let extra = {};
    const trimmed = String(extraText || '').trim();
    if (trimmed) {
      try {
        const parsed = JSON.parse(trimmed);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          Alert.alert(t('imageGen.alert.extraInvalid.title'), t('imageGen.alert.extraInvalid.bodyObject'));
          return;
        }
        extra = parsed;
      } catch (parseError) {
        Alert.alert(t('imageGen.alert.extraInvalid.title'), t('imageGen.alert.extraInvalid.bodyJson'));
        return;
      }
    }
    const next = {
      ...settings,
      providers: {
        ...settings.providers,
        [providerId]: { ...(settings.providers[providerId] || {}), extra },
      },
    };
    try {
      const saved = await saveImageGenSettings(next);
      setSettings(saved);
      Alert.alert(t('settings.api.saved.title'), t('settings.api.saved.body'));
    } catch (error2) {
      Alert.alert(t('settings.api.saved.title'), t('error.storage.imageGenSettingsReadFailed') || String(error2 && error2.message));
    }
  };

  const detect = async () => {
    if (!provider || detecting) return;
    const probeConfig = {
      baseUrl: String(config.baseUrl || provider.baseUrl || '').trim(),
      apiKey: String(config.apiKey || '').trim(),
      model: String(config.model || provider.defaultModel || '').trim(),
    };
    setDetecting(true);
    try {
      const result = await detectImageProvider({ provider, config: probeConfig, model: probeConfig.model });
      if (result && result.ok) {
        const note = result.modelFound === false ? `\n${t('imageGen.detect.modelNote')}` : '';
        Alert.alert(t('imageGen.alert.detectOk.title'), `${result.message || ''}${note}`);
      } else if (result && result.needsProbe) {
        Alert.alert(t('imageGen.alert.probeUnavailable.title'), t('imageGen.alert.probeUnavailable.body'), [
          { text: t('imageGen.cancel'), style: 'cancel' },
          {
            text: t('imageGen.probe.button'),
            onPress: async () => {
              try {
                const probe = await probeImageProvider({
                  provider,
                  config: probeConfig,
                  model: probeConfig.model,
                  prompt: String(prompt || '').trim(),
                });
                Alert.alert(t('imageGen.alert.detectOk.title'), t('imageGen.probe.okBody', { n: probe.images }));
              } catch (probeError) {
                Alert.alert(t('imageGen.alert.detectFailed.title'), maskSecrets((probeError && probeError.message) || t('imageGen.probe.failedBody')));
              }
            },
          },
        ]);
      } else {
        Alert.alert(t('imageGen.alert.detectFailed.title'), (result && result.error) || t('imageGen.detect.unreachable'));
      }
    } catch (detectError) {
      Alert.alert(t('imageGen.alert.detectFailed.title'), maskSecrets((detectError && detectError.message) || t('imageGen.detect.unreachable')));
    } finally {
      setDetecting(false);
    }
  };

  const openApiKeyUrl = async () => {
    if (!provider || !provider.apiKeyUrl) {
      Alert.alert(t('imageGen.alert.getApiKey.title'), provider && provider.keyHintKey ? t(provider.keyHintKey) : t('imageGen.alert.getApiKey.body'));
      return;
    }
    try {
      await getBridge().app.openExternal(provider.apiKeyUrl);
    } catch (openError) {
      Alert.alert(t('imageGen.alert.openLinkFailed.title'), provider.apiKeyUrl);
    }
  };

  const pickReference = async () => {
    const picked = await getBridge().media.pick('image');
    const item = picked && !picked.canceled && Array.isArray(picked.items) ? picked.items[0] : null;
    if (!item) return;
    const ext = (String(item.uri || '').split('.').pop() || 'png').slice(0, 5);
    const destination = `${documentDirectory}chat-images/ref-${Date.now()}.${ext}`;
    try {
      await getBridge().fs.copy(item.uri, destination);
      markMediaWrite(destination);
      setReference(destination);
    } catch (pickError) {
      Alert.alert(t('character.edit.alert.readImageFailed.title'), t('character.edit.alert.readImageFailed.body'));
    } finally {
      getBridge().fs.delete(item.uri, true).catch(() => {});
    }
  };

  const run = async () => {
    if (busy) return;
    if (!provider) {
      Alert.alert(t('imageGen.title'), t('imageGen.pickService'));
      return;
    }
    if (!String(prompt || '').trim() && !reference) {
      Alert.alert(t('imageGen.title'), t('error.imageGen.promptRequired') || t('imageGen.promptLabel'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      let imageFile = '';
      const imageMime = reference ? mimeFromName(reference) : '';
      if (reference) {
        const base64 = await getBridge().fs.read(reference, 'base64');
        imageFile = `data:${imageMime};base64,${base64}`;
      }
      const generated = await generateImage({
        provider,
        config,
        prompt: String(prompt || '').trim(),
        imageFile: imageFile || undefined,
        imageUri: reference || undefined,
        imageMime: imageMime || undefined,
        model: config.model || undefined,
        size: size || undefined,
        seed: (() => {
          const value = String(seed || '').trim();
          if (!value) return undefined;
          const num = Number(value);
          return Number.isFinite(num) ? num : undefined;
        })(),
      });
      const images = Array.isArray(generated && generated.images) ? generated.images : [];
      if (images.length === 0) throw new Error(t('common.error.retryLater'));
      const saved = [];
      for (let index = 0; index < images.length; index += 1) {
        const raw = images[index] && (images[index].base64 || images[index].data || images[index].url);
        if (!raw) continue;
        const ext = extFromRaw(raw);
        const destination = `${documentDirectory}chat-images/gen-${Date.now()}-${index}.${ext}`;
        if (/^https?:/i.test(String(raw))) {
          await getBridge().fs.download(String(raw), destination);
        } else {
          const base64 = String(raw).replace(/^data:[^;]+;base64,/, '');
          await getBridge().fs.write(destination, base64, 'base64');
        }
        markMediaWrite(destination);
        saved.push(destination);
      }
      if (saved.length === 0) throw new Error(t('common.error.retryLater'));
      setResults(current => [...saved, ...current].slice(0, 30));
    } catch (error3) {
      setError(String((error3 && error3.message) || error3));
    } finally {
      setBusy(false);
    }
  };

  const saveAs = async item => {
    if (!item) return;
    const ext = item.split('.').pop() || 'png';
    try {
      await getBridge().backup.saveAs(
        item,
        `image-${Date.now()}.${ext}`,
        [{ name: ext.toUpperCase(), extensions: [ext] }]
      );
    } catch (saveError) {
      Alert.alert(t('chat.send.fail.title'), t('common.error.retryLater'));
    }
  };

  const providerOptions = IMAGE_PROVIDERS.map(item => ({ value: item.id, label: item.label || item.id }));

  return (
    <div style={{ flex: 1, overflow: 'auto', padding: 16, minWidth: 0 }}>
      <Card title={t('imageGen.title')} hint={t('imageGen.pickService')} palette={palette} fonts={fonts}>
        {loading ? (
          <div style={{ fontSize: fonts.scaled(11), color: palette.textMuted }}>{t('backup.progress.ratio')}</div>
        ) : (
          <>
            <Field label={t('imageGen.pickService')} palette={palette} fonts={fonts}>
              <Select
                value={providerId}
                options={providerOptions}
                onChange={value => setSettings(current => ({ ...current, activeProvider: value }))}
                palette={palette}
                fonts={fonts}
              />
            </Field>
            {provider ? (
              <>
                <Field
                  label={t('settings.api.baseUrl')}
                  hint={provider.baseUrlPlaceholder || provider.baseUrl || ''}
                  palette={palette}
                  fonts={fonts}
                >
                  <TextInput
                    value={config.baseUrl || ''}
                    onChange={value => patchProvider({ baseUrl: value })}
                    placeholder={provider.baseUrlPlaceholder || provider.baseUrl || ''}
                    palette={palette}
                    fonts={fonts}
                  />
                </Field>
                <Field label={t('settings.vector.apiKey')} palette={palette} fonts={fonts}>
                  <SecretInput
                    value={config.apiKey || ''}
                    onChange={value => patchProvider({ apiKey: value })}
                    palette={palette}
                    fonts={fonts}
                  />
                </Field>
                <Field label={t('imageGen.modelLabel')} palette={palette} fonts={fonts}>
                  <TextInput
                    value={config.model || ''}
                    onChange={value => patchProvider({ model: value })}
                    placeholder={provider.defaultModel || ''}
                    palette={palette}
                    fonts={fonts}
                  />
                </Field>
                <Field label={t('imageGen.extraLabel')} palette={palette} fonts={fonts}>
                  <TextInput
                    value={extraText}
                    onChange={setExtraText}
                    placeholder="{}"
                    palette={palette}
                    fonts={fonts}
                  />
                </Field>
                <Row>
                  <Button label={t('common.save')} onClick={persist} palette={palette} fonts={fonts} primary />
                  <Button
                    label={detecting ? t('imageGen.detecting') : t('imageGen.detectConnectivity')}
                    onClick={detect}
                    palette={palette}
                    fonts={fonts}
                    disabled={detecting}
                  />
                  <Button
                    label={t('imageGen.alert.getApiKey.title')}
                    onClick={openApiKeyUrl}
                    palette={palette}
                    fonts={fonts}
                  />
                </Row>
              </>
            ) : null}
          </>
        )}
      </Card>

      <Card title={t('imageGen.promptLabel')} palette={palette} fonts={fonts}>
        <TextInput
          value={prompt}
          onChange={setPrompt}
          placeholder={t('imageGen.promptPlaceholder')}
          palette={palette}
          fonts={fonts}
        />
        <Row>
          <div style={{ width: 120 }}>
            <TextInput
              value={size}
              onChange={setSize}
              placeholder={t('imageGen.sizeLabel')}
              palette={palette}
              fonts={fonts}
            />
          </div>
          <div style={{ width: 130 }}>
            <TextInput
              value={seed}
              onChange={setSeed}
              placeholder={t('imageGen.seedPlaceholder')}
              palette={palette}
              fonts={fonts}
            />
          </div>
          <Button label={t('imageGen.pickImage')} onClick={pickReference} palette={palette} fonts={fonts} />
          {reference ? (
            <Button label={t('character.fields.image.clear')} onClick={() => setReference('')} palette={palette} fonts={fonts} />
          ) : null}
        </Row>
        {reference ? (
          <img
            src={mediaUrl(reference) || ''}
            alt=""
            style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 8, border: `1px solid ${palette.divider}` }}
          />
        ) : null}
        <Row>
          <Button
            label={busy ? t('backup.progress.ratio') : t('imageGen.generate')}
            onClick={run}
            palette={palette}
            fonts={fonts}
            primary
            disabled={busy}
          />
        </Row>
        {error ? (
          <div style={{ fontSize: fonts.scaled(11), color: palette.danger || '#ff5a5f', lineHeight: 1.6, wordBreak: 'break-word' }}>
            {error}
          </div>
        ) : null}
      </Card>

      {results.length > 0 ? (
        <Card title={t('imageGen.title')} palette={palette} fonts={fonts}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
            {results.map(item => (
              <div key={item} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <img
                  src={mediaUrl(item) || ''}
                  alt=""
                  style={{ width: '100%', borderRadius: 10, border: `1px solid ${palette.divider}` }}
                />
                <Button label={t('chat.bubble.saveImage')} onClick={() => saveAs(item)} palette={palette} fonts={fonts} primary />
              </div>
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
