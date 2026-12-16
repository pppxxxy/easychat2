// 「图片来源」名单编辑器（设置 → 对话体验 → 图片下载 下方）。
//
// 与手机 ExtensionsSection 的图片来源区同口径：名单为空 = 不限制站点；
// 添加后只允许名单内站点（可带引用页 Referer 应对防盗链）。
// 状态与持久化全部复用共享 hook useImageDownloadSources（不另写一份读写）。
import { useState } from 'react';

import { useImageDownloadSources } from '../../../src/settings/useImageDownloadSources.js';
import { useTranslation } from '../../../src/i18n/I18nContext.js';
import { Button, Field, Row, TextInput } from './ui.jsx';

export default function ImageDownloadSourcesEditor({ palette, fonts }) {
  const { t } = useTranslation();
  const { imageDownloadSources, addImageDownloadSource, removeImageDownloadSource } = useImageDownloadSources();
  const [host, setHost] = useState('');
  const [referer, setReferer] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    if (busy) return;
    const value = String(host || '').trim();
    if (!value) {
      setError(t('settings.downloadImage.sources.invalid'));
      return;
    }
    setBusy(true);
    setError('');
    let result = null;
    try {
      result = await addImageDownloadSource({ host: value, referer });
    } catch (err) {
      result = { ok: false, reason: 'storage' };
    }
    setBusy(false);
    if (result && result.ok) {
      setHost('');
      setReferer('');
      return;
    }
    const reason = result && result.reason;
    setError(
      reason === 'limit'
        ? t('settings.downloadImage.sources.limit')
        : (reason === 'invalid'
          ? t('settings.downloadImage.sources.invalid')
          : t('settings.downloadImage.sources.failed'))
    );
  };

  const remove = async target => {
    if (busy) return;
    setBusy(true);
    try {
      await removeImageDownloadSource(target);
    } catch (err) {
      // 失败静默：列表保持原样（hook 读回真实名单）。
    }
    setBusy(false);
  };

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      gap: 8,
      border: `1px solid ${palette.divider}`,
      borderRadius: 10,
      padding: 12,
      background: palette.surfaceAlt,
    }}
    >
      <strong style={{ fontSize: fonts.scaled(12), color: palette.text }}>
        {t('settings.downloadImage.sources.title')}
      </strong>
      <div style={{ fontSize: fonts.scaled(10), color: palette.textFaint, lineHeight: 1.6 }}>
        {t('settings.downloadImage.sources.hint')}
      </div>
      {imageDownloadSources.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {imageDownloadSources.map(source => (
            <div
              key={source.host}
              style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <span style={{ fontSize: fonts.scaled(12), color: palette.text }}>{source.host}</span>
                {source.referer ? (
                  <span style={{ fontSize: fonts.scaled(10), color: palette.textFaint, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {t('settings.downloadImage.sources.refererMeta', { referer: source.referer })}
                  </span>
                ) : null}
              </div>
              <Button
                label={t('settings.downloadImage.sources.remove', { host: source.host })}
                onClick={() => remove(source.host)}
                palette={palette}
                fonts={fonts}
                disabled={busy}
                tone={palette.danger}
              />
            </div>
          ))}
        </div>
      ) : (
        <div style={{ fontSize: fonts.scaled(10), color: palette.textFaint }}>
          {t('settings.downloadImage.sources.empty')}
        </div>
      )}
      <Row>
        <Field label={t('settings.downloadImage.sources.hostLabel')} palette={palette} fonts={fonts}>
          <TextInput
            value={host}
            onChange={setHost}
            placeholder={t('settings.downloadImage.sources.hostPlaceholder')}
            palette={palette}
            fonts={fonts}
            disabled={busy}
          />
        </Field>
        <Field label={t('settings.downloadImage.sources.refererLabel')} palette={palette} fonts={fonts}>
          <TextInput
            value={referer}
            onChange={setReferer}
            placeholder={t('settings.downloadImage.sources.refererPlaceholder')}
            palette={palette}
            fonts={fonts}
            disabled={busy}
          />
        </Field>
      </Row>
      <div style={{ fontSize: fonts.scaled(10), color: palette.textFaint, lineHeight: 1.6 }}>
        {t('settings.downloadImage.sources.refererHint')}
      </div>
      {error ? (
        <div style={{ fontSize: fonts.scaled(10), color: palette.danger || palette.textMuted }}>{error}</div>
      ) : null}
      <div>
        <Button
          label={t('settings.downloadImage.sources.add')}
          onClick={submit}
          palette={palette}
          fonts={fonts}
          primary
          disabled={busy}
        />
      </div>
    </div>
  );
}
