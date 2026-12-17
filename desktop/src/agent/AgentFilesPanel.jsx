// Right-panel workspace file browser with a read-only text preview.
import { useCallback, useEffect, useState } from 'react';

import { useTranslation } from '../../../src/i18n/I18nContext.js';
import { getBridge } from '../platform/bridge.js';
import { formatBytes } from './agentView.js';

export default function AgentFilesPanel({ workspaceRoot, palette, fonts, refreshTick = 0 }) {
  const { t } = useTranslation();
  const bridge = getBridge();
  const [currentPath, setCurrentPath] = useState('.');
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);

  const load = useCallback(async (path = '.') => {
    if (!bridge || !workspaceRoot) return;
    setLoading(true);
    setError('');
    try {
      const result = await bridge.agent.listDir({ root: workspaceRoot, path });
      setEntries(Array.isArray(result.entries) ? result.entries : []);
      setCurrentPath(result.path || '.');
    } catch (loadError) {
      setEntries([]);
      setError(String((loadError && loadError.message) || loadError));
    } finally {
      setLoading(false);
    }
  }, [bridge, workspaceRoot]);

  useEffect(() => {
    setPreview(null);
    load('.');
  }, [workspaceRoot, refreshTick, load]);

  const openEntry = async entry => {
    if (entry.type === 'dir') {
      setPreview(null);
      await load(entry.path);
      return;
    }
    setPreview({ path: entry.path, loading: true, text: '', totalLines: 0, error: '' });
    try {
      const result = await bridge.agent.read({
        root: workspaceRoot,
        path: entry.path,
        offset: 1,
        limit: 400,
        allowOutside: false,
      });
      setPreview({
        path: result.path,
        loading: false,
        text: result.lines.map(line => `${String(line.number).padStart(4, ' ')}| ${line.text}`).join('\n'),
        totalLines: result.totalLines,
        truncated: result.truncated,
        error: '',
      });
    } catch (readError) {
      setPreview({
        path: entry.path,
        loading: false,
        text: '',
        totalLines: 0,
        error: String((readError && readError.message) || readError),
      });
    }
  };

  const parentPath = () => {
    const parts = String(currentPath || '.').split('/').filter(Boolean);
    if (parts.length <= 1) return '.';
    parts.pop();
    return parts.join('/');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
      <div style={{ padding: '8px 10px', display: 'flex', gap: 6, alignItems: 'center', borderBottom: `1px solid ${palette.divider}` }}>
        <button
          type="button"
          onClick={() => { setPreview(null); load(parentPath()); }}
          disabled={currentPath === '.'}
          style={{
            background: 'transparent',
            color: palette.textMuted,
            border: `1px solid ${palette.divider}`,
            borderRadius: 6,
            padding: '2px 7px',
            cursor: currentPath === '.' ? 'default' : 'pointer',
            fontSize: fonts.scaled(11),
            opacity: currentPath === '.' ? 0.4 : 1,
          }}
        >
          ↑
        </button>
        <span style={{ flex: 1, minWidth: 0, fontSize: fonts.scaled(11), color: palette.textMuted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={currentPath}>
          {currentPath}
        </span>
        <button
          type="button"
          onClick={() => { load(currentPath); }}
          title={t('desktop.agent.files.refresh')}
          style={{
            background: 'transparent',
            color: palette.textMuted,
            border: `1px solid ${palette.divider}`,
            borderRadius: 6,
            padding: '2px 7px',
            cursor: 'pointer',
            fontSize: fonts.scaled(11),
          }}
        >
          ↻
        </button>
      </div>
      {error ? (
        <div style={{ padding: 10, fontSize: fonts.scaled(11), color: palette.danger || '#ff8787' }}>{error}</div>
      ) : null}
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '6px 6px' }}>
        {loading && entries.length === 0 ? (
          <div style={{ padding: 8, fontSize: fonts.scaled(11), color: palette.textFaint }}>{t('desktop.agent.loading')}</div>
        ) : null}
        {entries.map(entry => (
          <button
            key={entry.path}
            type="button"
            onClick={() => openEntry(entry)}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              textAlign: 'left',
              background: preview && preview.path === entry.path ? palette.surfaceAlt : 'transparent',
              border: 'none',
              borderRadius: 6,
              color: palette.text,
              padding: '5px 7px',
              cursor: 'pointer',
              fontSize: fonts.scaled(11.5),
            }}
          >
            <span style={{ flex: 'none' }}>{entry.type === 'dir' ? '📁' : '📄'}</span>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {entry.name}
            </span>
            {entry.type === 'file' ? (
              <span style={{ fontSize: fonts.scaled(9.5), color: palette.textFaint, flex: 'none' }}>{formatBytes(entry.size)}</span>
            ) : null}
          </button>
        ))}
        {!loading && !error && entries.length === 0 ? (
          <div style={{ padding: 8, fontSize: fonts.scaled(11), color: palette.textFaint }}>{t('desktop.agent.files.empty')}</div>
        ) : null}
      </div>
      {preview ? (
        <div style={{
          borderTop: `1px solid ${palette.divider}`,
          maxHeight: '45%',
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
        }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 8px', background: palette.surfaceAlt }}>
            <span style={{ flex: 1, minWidth: 0, fontSize: fonts.scaled(10.5), color: palette.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={preview.path}>
              {preview.path}
            </span>
            <button
              type="button"
              onClick={() => setPreview(null)}
              style={{ background: 'transparent', border: 'none', color: palette.textFaint, cursor: 'pointer', fontSize: 12 }}
            >
              ×
            </button>
          </div>
          <div style={{ overflow: 'auto', padding: '6px 8px', fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: fonts.scaled(10.5), lineHeight: 1.5, color: palette.textMuted, whiteSpace: 'pre' }}>
            {preview.loading ? t('desktop.agent.loading') : (preview.error || preview.text)}
            {preview.truncated ? `\n… (${preview.totalLines} lines total)` : ''}
          </div>
        </div>
      ) : null}
    </div>
  );
}
