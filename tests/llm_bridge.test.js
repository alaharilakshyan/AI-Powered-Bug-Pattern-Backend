import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startWorkstationServer } from '../src/ui/server.js';

function requestJson(url, options = {}, body = null) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const req = http.request(parsed, options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ statusCode: res.statusCode, body: JSON.parse(data) });
        } catch {
          resolve({ statusCode: res.statusCode, body: data });
        }
      });
    });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

test('LLM Service Bridge - Connects Workstation to LLM FastAPI service and handles offline Ollama cleanly', async (t) => {
  // Start a mock LLM/api.py server
  const mockLlmServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => raw += c);
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url === '/health') {
        res.end(JSON.stringify({
          status: 'ok',
          model: 'qwen2.5-coder:3b',
          rag_questions_cached: 179,
          rag_answers_cached: 5786,
          neo4j_configured: false,
          neo4j_connected: false
        }));
      } else if (req.url === '/analyze') {
        const parsed = JSON.parse(raw || '{}');
        if (parsed.error_log && parsed.error_log.includes('SIMULATE_OFFLINE_OLLAMA')) {
          res.end(JSON.stringify({
            report_id: 'rep-offline-1',
            model: 'qwen2.5-coder:3b',
            rag: {
              found: true,
              summary: 'React Router Switch migration',
              past_solution: 'Use <Routes> instead of <Switch>.'
            },
            error_category: 'Configuration',
            bug_type: 'Ollama Service Offline',
            root_cause: 'Cannot establish connection to http://127.0.0.1:11434.',
            plain_explanation: 'Start Ollama.',
            code_patch: '',
            tree_nodes: [],
            neo4j: { saved: false, detail: 'Skipped' }
          }));
        } else {
          res.end(JSON.stringify({
            report_id: 'rep-live-1',
            model: 'qwen2.5-coder:3b',
            rag: {
              found: true,
              summary: "Attempted import error: 'Switch' is not exported from 'react-router-dom'",
              past_solution: 'Replace Switch with Routes in react-router-dom v6.'
            },
            error_category: 'Build/Compile',
            bug_type: 'Deprecated Import Error',
            root_cause: 'Switch was removed in react-router-dom v6.',
            plain_explanation: 'React Router v6 replaced <Switch> with <Routes>.',
            code_patch: "import { Routes, Route } from 'react-router-dom';",
            tree_nodes: [
              { id: 'root', label: 'Root Cause: Deprecated Switch import', parent: null },
              { id: 'fix', label: 'Resolution: Switch -> Routes', parent: 'root' }
            ],
            neo4j: { saved: false, detail: 'Skipped' }
          }));
        }
      } else if (req.url === '/chat') {
        res.end(JSON.stringify({
          reply: 'Replace Switch with Routes.',
          model: 'qwen2.5-coder:3b',
          rag: { found: true, summary: 'Switch -> Routes' }
        }));
      } else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
  });

  await new Promise(resolve => mockLlmServer.listen(0, '127.0.0.1', resolve));
  const mockLlmPort = mockLlmServer.address().port;

  const workstation = await startWorkstationServer({ port: 4630 });

  t.after(async () => {
    await workstation.close();
    await new Promise(resolve => mockLlmServer.close(resolve));
  });

  // Point workstation llmServiceUrl to mock LLM server
  const cfgRes = await requestJson(`${workstation.url}/api/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, { llmServiceUrl: `http://127.0.0.1:${mockLlmPort}` });
  assert.equal(cfgRes.statusCode, 200);

  // 1. /api/llm/health proxy
  const healthRes = await requestJson(`${workstation.url}/api/llm/health`);
  assert.equal(healthRes.statusCode, 200);
  assert.equal(healthRes.body.connected, true);
  assert.equal(healthRes.body.rag_questions_cached, 179);

  // 2. /api/llm/test for llm_service
  const testRes = await requestJson(`${workstation.url}/api/llm/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, { provider: 'llm_service' });
  assert.equal(testRes.statusCode, 200);
  assert.equal(testRes.body.success, true);
  assert.ok(testRes.body.details.includes('179 RAG Qs'));

  // 3. /api/command with live LLM diagnosis
  const cmdRes = await requestJson(`${workstation.url}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    command: 'solve',
    provider: 'llm_service',
    trace: "Attempted import error: 'Switch' is not exported from 'react-router-dom'"
  });
  assert.equal(cmdRes.statusCode, 200);
  assert.equal(cmdRes.body.provider, 'llm_service');
  assert.equal(cmdRes.body.structured.errorType, 'Build/Compile: Deprecated Import Error');
  assert.ok(cmdRes.body.structured.dependencyTree.includes('Resolution: Switch -> Routes'));

  // 4. /api/command when Ollama inside LLM service is offline -> fuses RAG + heuristic cleanly
  const fallbackRes = await requestJson(`${workstation.url}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    command: 'solve',
    provider: 'llm_service',
    trace: "SIMULATE_OFFLINE_OLLAMA 'Switch' is not exported from 'react-router-dom'"
  });
  assert.equal(fallbackRes.statusCode, 200);
  assert.equal(fallbackRes.body.provider, 'llm_rag_fallback');
  assert.ok(fallbackRes.body.structured.communityEvidence);

  // 5. /api/llm/chat proxy
  const chatRes = await requestJson(`${workstation.url}/api/llm/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, { message: 'How to fix Switch error?' });
  assert.equal(chatRes.statusCode, 200);
  assert.equal(chatRes.body.reply, 'Replace Switch with Routes.');

  // 6. CLI src/api.js routes through LLM/api.py & Workstation bridge when remote endpoint is offline
  const prevApiUrl = process.env.BUGGRAPH_API_URL;
  const prevLlmUrl = process.env.LLM_ENGINE_URL;
  const prevWsUrl = process.env.BUGGRAPH_WORKSTATION_URL;
  process.env.BUGGRAPH_API_URL = 'http://127.0.0.1:59999';
  process.env.LLM_ENGINE_URL = `http://127.0.0.1:${mockLlmPort}`;
  process.env.BUGGRAPH_WORKSTATION_URL = workstation.url;

  try {
    const cliApi = await import(`../src/api.js?cliBridgeTest=${Date.now()}`);
    const status = await cliApi.checkStatus();
    assert.ok(status.mode.includes('Connected Local Bridge'));

    const solveRes = await cliApi.solveError({ error: "Attempted import error: 'Switch' is not exported from 'react-router-dom'" });
    assert.equal(solveRes.success, true);
    assert.ok(solveRes.engineSource.includes('LLM/api.py'));
    assert.equal(solveRes.rag.found, true);

    const explainRes = await cliApi.explainError({ error: "Attempted import error: 'Switch' is not exported from 'react-router-dom'" });
    assert.equal(explainRes.success, true);
    assert.ok(explainRes.rag.found);

    const fixRes = await cliApi.generateFix({ error: "Attempted import error: 'Switch' is not exported from 'react-router-dom'" });
    assert.equal(fixRes.success, true);
    assert.ok(fixRes.fixDiff.includes('Routes'));

    const sessionRes = await cliApi.sendDebugSession({ message: 'How to fix Switch error?' });
    assert.equal(sessionRes.success, true);
    assert.equal(sessionRes.reply, 'Replace Switch with Routes.');
  } finally {
    if (prevApiUrl === undefined) delete process.env.BUGGRAPH_API_URL; else process.env.BUGGRAPH_API_URL = prevApiUrl;
    if (prevLlmUrl === undefined) delete process.env.LLM_ENGINE_URL; else process.env.LLM_ENGINE_URL = prevLlmUrl;
    if (prevWsUrl === undefined) delete process.env.BUGGRAPH_WORKSTATION_URL; else process.env.BUGGRAPH_WORKSTATION_URL = prevWsUrl;
  }
});
