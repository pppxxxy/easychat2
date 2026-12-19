// 冒烟用的本地 OpenAI 兼容 SSE 服务（从 main.js 外提，守住 800 行棘轮）。
//
// 固定回复 SMOKE_REPLY；端口随机（127.0.0.1:0），只监听本机，进程随冒烟退出。
// 特殊输入：
//   - 群聊调度器（系统提示含 GROUP_SCHEDULER_MARK）→ 返回 roster 前两人的 JSON 名单；
//   - 「富HTML测试」/「渲染测试」→ 富 HTML / Markdown 夹具；
//   - 「角色卡冒烟」→ 第一轮返回 edit_character 工具调用（复制 default 卡），
//     第二轮校验工具结果里真的出现 default-copy-1 才回「角色卡已复制 OK」。
import http from 'node:http';

import {
  SMOKE_REPLY,
  MARKDOWN_SMOKE_REPLY,
  RICH_HTML_SMOKE_REPLY,
  GROUP_SCHEDULER_MARK,
  buildGroupSchedulerReply,
} from './smoke-fixtures.js';

export function startSmokeModelServer() {
  const server = http.createServer((request, response) => {
    console.log(`[smoke-model] ${request.method} ${request.url}`);
    let requestBody = '';
    request.on('data', chunk => {
      requestBody += chunk;
    });
    request.on('error', error => console.log(`[smoke-model] request error: ${error.message}`));
    request.on('end', () => {
      // 只按**最后一条用户消息**选回复：整段 body 包含历史里的标记，用 body.includes
      // 会让第一次渲染测试之后的每一轮都返回富 HTML。
      let lastUserText = '';
      let isScheduler = false;
      let hasToolResult = false;
      try {
        const parsed = JSON.parse(requestBody);
        const messages = Array.isArray(parsed && parsed.messages) ? parsed.messages : [];
        isScheduler = messages.some(message => message && message.role === 'system'
          && String(message.content || '').includes(GROUP_SCHEDULER_MARK));
        hasToolResult = messages.some(message => message && message.role === 'tool');
        for (let index = messages.length - 1; index >= 0; index -= 1) {
          const message = messages[index];
          if (!message || message.role !== 'user') continue;
          const content = message.content;
          lastUserText = typeof content === 'string'
            ? content
            : (Array.isArray(content)
              ? content.map(part => String((part && part.text) || '')).join(' ')
              : '');
          break;
        }
      } catch (error) {
        lastUserText = '';
      }
      // SSE 块以两个换行结尾；用 fromCharCode 构造，避免转义层级（源码可读、零歧义）。
      const separator = String.fromCharCode(10) + String.fromCharCode(10);
      const event = payload => 'data: ' + JSON.stringify(payload) + separator;
      if (lastUserText.includes('角色卡冒烟')) {
        response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        if (!hasToolResult) {
          const toolArgs = JSON.stringify({ source_id: 'default', patch: { name: '冒烟副本' } });
          response.write(event({
            choices: [{
              delta: {
                tool_calls: [{
                  index: 0,
                  id: 'call_char_1',
                  type: 'function',
                  function: { name: 'edit_character', arguments: toolArgs },
                }],
              },
            }],
          }));
          response.write(event({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }));
        } else {
          let copied = false;
          try {
            const parsed = JSON.parse(requestBody);
            copied = (parsed.messages || []).some(message => message && message.role === 'tool'
              && String(message.content || '').includes('default-copy-1'));
          } catch (error) {}
          response.write(event({ choices: [{ delta: { content: copied ? '角色卡已复制 OK' : '角色卡失败' } }] }));
          response.write(event({ choices: [{ delta: {}, finish_reason: 'stop' }] }));
        }
        response.write('data: [DONE]' + separator);
        response.end();
        return;
      }
      let reply;
      if (isScheduler) {
        // 从 roster 行「- 名字: …」取前两个成员名回给调度器。
        const rosterNames = [];
        try {
          const parsed = JSON.parse(requestBody);
          const nl = String.fromCharCode(10);
          const sys = (parsed.messages || []).map(message => String((message && message.content) || '')).join(nl);
          for (const line of sys.split(nl)) {
            const match = line.match(/^- ([^:]+):/);
            if (match) rosterNames.push(match[1].trim());
          }
        } catch (error) {}
        reply = buildGroupSchedulerReply(rosterNames);
      } else if (lastUserText.includes('富HTML测试')) {
        reply = RICH_HTML_SMOKE_REPLY;
      } else if (lastUserText.includes('渲染测试')) {
        reply = MARKDOWN_SMOKE_REPLY;
      } else {
        reply = SMOKE_REPLY;
      }
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      response.write(event({ choices: [{ delta: { content: reply } }] }));
      response.write(event({ choices: [{ delta: {}, finish_reason: 'stop' }] }));
      response.write('data: [DONE]' + separator);
      response.end();
    });
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1' });
    });
  });
}
