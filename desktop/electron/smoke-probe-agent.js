// Agent smoke probe (module): verifies the desktop agent host IPC and the Agent tab UI.
async function runAgentProbe({ waitFor, bridge, mockMode }) {
  const out = { attempted: true, ok: false };
  try {
    const headerButton = label => Array.from(document.querySelectorAll('header button'))
      .find(button => String(button.textContent || '').trim() === label);
    const tab = headerButton('智能体') || headerButton('Agent');
    out.tabFound = !!tab;
    if (!tab) throw new Error('agent tab not found');
    tab.click();
    out.screenSeen = !!(await waitFor(() => {
      const text = document.body.innerText || '';
      return (text.includes('桌面智能体') || text.includes('Desktop Agent')) ? true : null;
    }, 6000));
    out.bridgeOk = !!(bridge.agent && typeof bridge.agent.env === 'function');
    if (!out.bridgeOk) throw new Error('agent bridge missing');

    const env = await bridge.agent.env();
    const workspace = await bridge.agent.defaultWorkspace();
    out.workspace = !!(workspace && workspace.path);
    await bridge.agent.write({ root: workspace.path, path: 'smoke.txt', content: 'agent-ipc-ok' });
    const read = await bridge.agent.read({ root: workspace.path, path: 'smoke.txt' });
    out.fsOk = !!(read && Array.isArray(read.lines)
      && read.lines.some(line => String(line.text || '').includes('agent-ipc-ok')));
    const listed = await bridge.agent.listDir({ root: workspace.path, path: '.' });
    out.listOk = !!(listed && Array.isArray(listed.entries)
      && listed.entries.some(entry => entry.name === 'smoke.txt'));
    const command = env.platform === 'win32' ? 'Write-Output smoke-shell-ok' : 'printf smoke-shell-ok';
    const shell = await bridge.agent.shellExec({
      callId: 'smoke-agent-shell',
      root: workspace.path,
      command,
      description: 'Smoke shell check',
    });
    out.shellOk = !!(shell && shell.exitCode === 0 && String(shell.stdout || '').includes('smoke-shell-ok'));

    await bridge.agent.sessionWrite({
      id: 'smoke-agent-session',
      data: { id: 'smoke-agent-session', title: 'Smoke', createdAt: 1, updatedAt: 2, events: [] },
    });
    const sessions = await bridge.agent.sessionList();
    out.sessionOk = Array.isArray(sessions) && sessions.some(item => item.id === 'smoke-agent-session');
    await bridge.agent.sessionDelete('smoke-agent-session');

    if (mockMode) {
      const textarea = await waitFor(() => {
        const nodes = Array.from(document.querySelectorAll('main textarea'));
        return nodes.find(node => {
          const placeholder = String(node.placeholder || '');
          return placeholder.includes('描述任务') || placeholder.includes('Describe a task');
        }) || nodes[0] || null;
      }, 4000);
      out.composerSeen = !!textarea;
      if (textarea) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        setter.call(textarea, '桌面智能体冒烟');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        const send = await waitFor(() => Array.from(document.querySelectorAll('button'))
          .find(button => (button.textContent === '发送' || button.textContent === 'Send') && !button.disabled), 5000);
        out.sendButtonSeen = !!send;
        if (send) {
          send.click();
          out.replySeen = !!(await waitFor(() => (document.body.innerText || '').includes('桌面流式回复 OK'), 30000));
          for (let attempt = 0; attempt < 50; attempt += 1) {
            const list = await bridge.agent.sessionList();
            if (Array.isArray(list) && list.some(item => item.eventCount > 0)) {
              out.sessionSaved = true;
              break;
            }
            await new Promise(resolve => setTimeout(resolve, 100));
          }
          if (out.replySeen) {
            // 角色卡工具链路：让 mock 模型调用 edit_character（复制默认卡并改名），
            // 工具执行结果必须真的出现 default-copy-1，模型才回「角色卡已复制 OK」。
            setter.call(textarea, '角色卡冒烟');
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
            const sendCard = await waitFor(() => Array.from(document.querySelectorAll('button'))
              .find(button => (button.textContent === '发送' || button.textContent === 'Send') && !button.disabled), 5000);
            if (sendCard) {
              sendCard.click();
              out.cardToolOk = !!(await waitFor(() => (document.body.innerText || '').includes('角色卡已复制 OK'), 30000));
              const library = await bridge.kv.get('@easychat2_character_index');
              out.cardCopied = String(library || '').includes('default-copy-1');
            }
          }
          if (!out.replySeen) {
            const sessionsNow = await bridge.agent.sessionList().catch(() => []);
            const latest = Array.isArray(sessionsNow) && sessionsNow[0] ? sessionsNow[0] : null;
            const data = latest ? await bridge.agent.sessionRead(latest.id).catch(() => null) : null;
            const assistantText = data && Array.isArray(data.events)
              ? data.events.filter(event => event.type === 'assistant/message').map(event => String(event.text || '')).join(' | ')
              : '';
            out.diag = {
              assistantText,
              mainText: String((document.querySelector('main') && document.querySelector('main').innerText) || '').slice(-1200),
              bodyTail: String(document.body.innerText || '').slice(-1600),
            };
          }
        }
      }
    }

    const chatTab = headerButton('聊天') || headerButton('Chat');
    if (chatTab) chatTab.click();
    await new Promise(resolve => setTimeout(resolve, 300));
    out.ok = !!(out.tabFound && out.screenSeen && out.bridgeOk && out.workspace
      && out.fsOk && out.listOk && out.shellOk && out.sessionOk
      && (!mockMode || (out.composerSeen && out.sendButtonSeen && out.replySeen && out.sessionSaved
        && out.cardToolOk && out.cardCopied)));
  } catch (error) {
    out.ok = false;
    out.error = String((error && error.message) || error);
  }
  return out;
}

globalThis.__easychat2RunAgentProbe = runAgentProbe;
undefined;
