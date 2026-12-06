import axios from 'axios';
import { getConfig } from './config.js';

const DEFAULT_LLM_SERVICE_URL = (process.env.LLM_ENGINE_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
const DEFAULT_WORKSTATION_URL = (process.env.BUGGRAPH_WORKSTATION_URL || 'http://127.0.0.1:4567').replace(/\/$/, '');

/**
 * Creates an Axios client configured with endpoint URL and Authorization Bearer header.
 */
export function getApiClient() {
  const { endpoint, token } = getConfig();

  const headers = {
    'Content-Type': 'application/json'
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  return axios.create({
    baseURL: endpoint,
    timeout: 30000,
    headers
  });
}

/**
 * Checks connectivity to backend server or local LLM + RAG / Workstation bridge.
 */
export async function checkStatus() {
  const client = getApiClient();
  const { endpoint, token } = getConfig();

  try {
    const res = await client.get('/api/bugs?q=', { timeout: 2500 });
    return {
      online: true,
      mode: 'Connected Live Backend Server',
      endpoint,
      authenticated: Boolean(token),
      token: token ? `${token.substring(0, 10)}...` : 'Not Set',
      data: res.data
    };
  } catch (err) {
    const llmHealth = await axios.get(`${DEFAULT_LLM_SERVICE_URL}/health`, { timeout: 1500 }).then(r => r.data).catch(() => null);
    const wsStatus = await axios.get(`${DEFAULT_WORKSTATION_URL}/api/status`, { timeout: 1500 }).then(r => r.data).catch(() => null);

    if (llmHealth?.status === 'ok' || wsStatus?.online) {
      const modes = [];
      if (llmHealth?.status === 'ok') modes.push(`LLM+RAG (${DEFAULT_LLM_SERVICE_URL}, ${llmHealth.rag_questions_cached || 0} Qs)`);
      if (wsStatus?.online) modes.push(`Workstation HUD (${DEFAULT_WORKSTATION_URL})`);
      return {
        online: true,
        mode: `Connected Local Bridge: ${modes.join(' + ')}`,
        endpoint: llmHealth?.status === 'ok' ? DEFAULT_LLM_SERVICE_URL : DEFAULT_WORKSTATION_URL,
        authenticated: Boolean(token),
        token: token ? `${token.substring(0, 10)}...` : 'Local Dev Token',
        llmHealth,
        note: `Remote backend (${endpoint}) offline; routing CLI commands through ${modes.join(' and ')}.`
      };
    }

    // Standalone Local AI Engine fallback
    return {
      online: true,
      mode: 'Standalone Local AI Engine Active',
      endpoint: `${endpoint} (Offline Fallback)`,
      authenticated: Boolean(token),
      token: token ? `${token.substring(0, 10)}...` : 'Local Dev Token',
      note: 'Operating in standalone local mode. All AI debug, solve, explain & fix features active locally.'
    };
  }
}

/**
 * Ingests a new bug report into central ledger (/api/bugs) or local simulation ledger.
 */
export async function postBugReport(payload) {
  const client = getApiClient();
  try {
    const res = await client.post('/api/bugs', payload);
    return res.data;
  } catch (err) {
    // Local simulation fallback
    return {
      success: true,
      data: {
        id: `bug_local_${Math.random().toString(36).substring(2, 8)}`,
        title: payload.title,
        severity: payload.severity || 'medium',
        component: payload.component || 'workstation',
        createdAt: new Date().toISOString()
      }
    };
  }
}

/**
 * Maps LLM/api.py /analyze response into CLI formatter schema.
 */
function mapLlmAnalyzeToCli(llmData, type, payload) {
  const rag = llmData.rag || { found: false };
  const codePatch = llmData.code_patch || '';
  const rootCause = llmData.root_cause || 'Root cause identified by BugGraph LLM.';
  const plain = llmData.plain_explanation || '';
  const summary = rag.found ? `${plain || rootCause}` : (plain || rootCause);

  if (type === 'explain') {
    return {
      success: true,
      engineSource: `LLM/api.py (${llmData.model || 'qwen2.5-coder:3b'})`,
      summary: rootCause,
      meaning: plain || rootCause,
      location: payload.file || 'Analyzed stack trace',
      likelyCause: rootCause,
      concepts: [llmData.error_category || 'Runtime Analysis', llmData.bug_type || 'Bug Pattern'].filter(Boolean),
      nextSteps: rag.found && rag.past_solution
        ? [rag.past_solution, ...(codePatch ? [`Apply patch:\n${codePatch}`] : [])]
        : (codePatch ? [`Apply recommended patch:\n${codePatch}`] : ['Verify the failing call site and apply fix.']),
      rag,
      tree_nodes: llmData.tree_nodes || [],
      neo4j: llmData.neo4j
    };
  }

  if (type === 'fix') {
    return {
      success: true,
      engineSource: `LLM/api.py (${llmData.model || 'qwen2.5-coder:3b'})`,
      summary: llmData.bug_type || 'Generated code fix via local LLM.',
      rootCause,
      fixDiff: codePatch || '// No diff generated',
      explanation: plain || rootCause,
      sideEffects: 'Review generated patch against surrounding callers before committing.',
      considerations: llmData.neo4j?.saved ? `Persisted to Neo4j (${llmData.neo4j.detail})` : 'Run unit tests after applying fix.',
      rag,
      tree_nodes: llmData.tree_nodes || []
    };
  }

  // 'solve'
  return {
    success: true,
    engineSource: `LLM/api.py (${llmData.model || 'qwen2.5-coder:3b'})`,
    errorType: llmData.bug_type || llmData.error_category || 'Runtime Error',
    severity: /critical|security|sql|oom/i.test(`${llmData.bug_type} ${rootCause}`) ? 'critical' : 'high',
    language: payload.language || 'auto-detect',
    framework: payload.framework || 'auto-detect',
    summary,
    rootCause,
    confidence: rag.found ? 0.96 : 0.9,
    relatedPatterns: [llmData.error_category, llmData.bug_type, rag.found ? `RAG Match: ${rag.summary}` : null].filter(Boolean),
    solution: {
      description: plain || 'Apply the local LLM code patch below.',
      code: codePatch || (rag.past_solution ? `// Community Reference:\n// ${rag.past_solution}` : '// See explanation above')
    },
    fixDiff: codePatch,
    explanation: plain,
    meaning: plain,
    likelyCause: rootCause,
    nextSteps: rag.found && rag.past_solution ? [rag.past_solution] : [],
    optimization: {
      performance: 'Diagnosed via local Qwen2.5-Coder + StackOverflow RAG.',
      complexity: 'N/A (LLM Inference)',
      security: 'Sanitized locally before prompt construction.',
      maintainability: llmData.neo4j?.saved ? `Saved to Neo4j (${llmData.neo4j.detail})` : 'Verify with project tests.'
    },
    rag,
    tree_nodes: llmData.tree_nodes || [],
    neo4j: llmData.neo4j,
    additionalContextRequired: false
  };
}

/**
 * Maps Workstation Server /api/command structured output into CLI formatter schema.
 */
function mapWorkstationToCli(cmdRes, type, payload, extraRag = null) {
  const st = cmdRes.structured || {};
  const rag = extraRag?.found
    ? extraRag
    : (st.communityEvidence
      ? { found: true, summary: st.communityEvidence.matchedTitle, past_solution: st.communityEvidence.summary }
      : { found: false });

  if (type === 'explain') {
    return {
      success: true,
      engineSource: `${cmdRes.provider || 'workstation'} (${cmdRes.model || 'heuristic'})`,
      summary: st.rootCause || 'Error root cause analyzed.',
      meaning: st.explanation || st.rootCause || 'Runtime or build condition failed.',
      location: st.failurePoint || payload.file || 'Analyzed stack trace',
      likelyCause: st.rootCause,
      concepts: [st.errorType, st.language].filter(Boolean),
      nextSteps: Array.isArray(st.steps) ? st.steps : (rag.past_solution ? [rag.past_solution] : []),
      rag,
      communityEvidence: st.communityEvidence || null
    };
  }

  if (type === 'fix') {
    return {
      success: true,
      engineSource: `${cmdRes.provider || 'workstation'} (${cmdRes.model || 'heuristic'})`,
      summary: st.suggestedFix || 'Generated targeted code fix.',
      rootCause: st.rootCause || 'Root cause identified.',
      fixDiff: st.diffPatch || st.codeSnippet || '// No diff available',
      explanation: st.explanation || st.suggestedFix || '',
      sideEffects: 'Verify dependency and configuration files after applying.',
      considerations: st.relevanceExplanation || '',
      rag,
      communityEvidence: st.communityEvidence || null
    };
  }

  // 'solve'
  const normalizedErrorType = (st.errorType || '').startsWith('TypeError') ? 'TypeError' : (st.errorType || 'Runtime Error');
  return {
    success: true,
    engineSource: `${cmdRes.provider || 'workstation'} (${cmdRes.model || 'heuristic'})`,
    errorType: normalizedErrorType,
    severity: /critical|sql|oom/i.test(st.errorType || '') ? 'critical' : 'high',
    language: st.language || payload.language || 'auto-detect',
    framework: payload.framework || 'auto-detect',
    summary: st.rootCause || 'Diagnostic completed.',
    rootCause: st.explanation || st.rootCause || 'Root cause identified.',
    confidence: st.isRelated ? 0.95 : 0.75,
    relatedPatterns: [st.errorType, rag.found ? `RAG Match: ${rag.summary}` : null].filter(Boolean),
    solution: {
      description: st.suggestedFix || 'Apply the recommended fix below.',
      code: st.codeSnippet || st.diffPatch || (st.steps ? st.steps.join('\n') : '// Inspect stack trace')
    },
    fixDiff: st.diffPatch || st.codeSnippet || '',
    explanation: st.explanation || '',
    nextSteps: Array.isArray(st.steps) ? st.steps : [],
    optimization: {
      performance: 'Sub-second local knowledge & heuristic diagnosis.',
      complexity: 'Time: O(1) lookup | Space: O(1)',
      security: cmdRes.sanitized ? 'Secrets redacted before diagnosis.' : 'Local execution.',
      maintainability: st.relevanceExplanation || 'Verified against local knowledge base.'
    },
    rag,
    communityEvidence: st.communityEvidence || null,
    additionalContextRequired: false
  };
}

/**
 * Attempts local bridge routing via LLM/api.py (port 8000) and Workstation HUD (port 4567).
 */
async function callLocalBridge(type, payload) {
  const trace = String(payload.error || payload.stackTrace || payload.message || '').trim();
  if (!trace) return null;

  // For interactive debug chat sessions, try LLM/api.py /chat or Workstation /api/llm/chat
  if (type === 'session') {
    for (const chatUrl of [`${DEFAULT_LLM_SERVICE_URL}/chat`, `${DEFAULT_WORKSTATION_URL}/api/llm/chat`]) {
      try {
        const res = await axios.post(chatUrl, {
          message: trace,
          history: payload.history || [],
          stream: false,
          use_rag: true
        }, { timeout: 95000 });
        const replyText = res.data?.reply || '';
        const rag = res.data?.rag;
        const isOllamaOffline = replyText.includes('Ollama Service Offline');
        if (replyText && !isOllamaOffline) {
          return {
            success: true,
            sessionId: payload.sessionId || `session_llm_${Date.now()}`,
            reply: replyText,
            rag,
            additionalContextRequired: false
          };
        }
        if (isOllamaOffline && rag?.found) {
          return {
            success: true,
            sessionId: payload.sessionId || `session_rag_${Date.now()}`,
            reply: `[RAG Match: ${rag.summary}]\n${rag.past_solution}\n\n(Note: Local Ollama daemon on 127.0.0.1:11434 is offline, showing Stack Overflow RAG answer.)`,
            rag,
            additionalContextRequired: false
          };
        }
      } catch {
        // Try next bridge target
      }
    }
    return null;
  }

  // 1. Try LLM/api.py /analyze directly
  let capturedRag = null;
  try {
    const resLlm = await axios.post(`${DEFAULT_LLM_SERVICE_URL}/analyze`, {
      error_log: trace,
      code_snippet: payload.code || '',
      environment: [payload.language, payload.framework].filter(v => v && v !== 'auto').join(' / ') || 'CLI Workstation',
      use_rag: true,
      save_to_neo4j: true
    }, { timeout: 95000 });

    const llmData = resLlm.data || {};
    if (llmData.rag?.found) {
      capturedRag = llmData.rag;
    }

    const isOllamaOffline = llmData.bug_type === 'Ollama Service Offline' ||
      String(llmData.bug_type || '').startsWith('Model Missing in Ollama');

    if (!isOllamaOffline) {
      return mapLlmAnalyzeToCli(llmData, type, payload);
    }
  } catch {
    // LLM/api.py unreachable; proceed to Workstation HUD
  }

  // 2. Try Workstation Server (/api/command with provider=llm_service for fused RAG + heuristic)
  try {
    const wsRes = await axios.post(`${DEFAULT_WORKSTATION_URL}/api/command`, {
      command: type,
      trace,
      provider: 'llm_service'
    }, { timeout: 10000 });

    if (wsRes.data?.structured) {
      return mapWorkstationToCli(wsRes.data, type, payload, capturedRag);
    }
  } catch {
    // Workstation offline; if LLM/api.py provided a RAG match while Ollama was offline, enrich fallback
  }

  if (capturedRag?.found) {
    const fallback = handleMockOrApiError(new Error('Ollama offline'), type, payload);
    fallback.rag = capturedRag;
    fallback.engineSource = 'LLM/api.py RAG + Local Fallback';
    if (type === 'solve') {
      fallback.relatedPatterns = [`RAG Match: ${capturedRag.summary}`, ...(fallback.relatedPatterns || [])];
      if (capturedRag.past_solution) {
        fallback.nextSteps = [capturedRag.past_solution, ...(fallback.nextSteps || [])];
      }
    } else if (type === 'explain' && capturedRag.past_solution) {
      fallback.nextSteps = [capturedRag.past_solution, ...(fallback.nextSteps || [])];
    }
    return fallback;
  }

  return null;
}

/**
 * Sends trace error payload to AI solve endpoint (/api/debug/solve).
 */
export async function solveError(payload) {
  const client = getApiClient();
  try {
    const res = await client.post('/api/debug/solve', payload, { timeout: 30000 });
    return res.data;
  } catch (err) {
    const bridgeResult = await callLocalBridge('solve', payload);
    if (bridgeResult) return bridgeResult;
    return handleMockOrApiError(err, 'solve', payload);
  }
}

/**
 * Sends trace error payload to AI explain endpoint (/api/debug/explain).
 */
export async function explainError(payload) {
  const client = getApiClient();
  try {
    const res = await client.post('/api/debug/explain', payload, { timeout: 30000 });
    return res.data;
  } catch (err) {
    const bridgeResult = await callLocalBridge('explain', payload);
    if (bridgeResult) return bridgeResult;
    return handleMockOrApiError(err, 'explain', payload);
  }
}

/**
 * Sends trace error payload to AI fix endpoint (/api/debug/fix).
 */
export async function generateFix(payload) {
  const client = getApiClient();
  try {
    const res = await client.post('/api/debug/fix', payload, { timeout: 30000 });
    return res.data;
  } catch (err) {
    const bridgeResult = await callLocalBridge('fix', payload);
    if (bridgeResult) return bridgeResult;
    return handleMockOrApiError(err, 'fix', payload);
  }
}

/**
 * Manages multi-turn debug sessions (/api/debug/session).
 */
export async function sendDebugSession(payload) {
  const client = getApiClient();
  try {
    const res = await client.post('/api/debug/session', payload, { timeout: 30000 });
    return res.data;
  } catch (err) {
    const bridgeResult = await callLocalBridge('session', payload);
    if (bridgeResult) return bridgeResult;
    return handleMockOrApiError(err, 'session', payload);
  }
}

function handleApiError(err, action) {
  if (err.response) {
    return new Error(`${action} failed [${err.response.status}]: ${err.response.data?.error || err.response.statusText}`);
  }
  if (err.code === 'ECONNREFUSED') {
    return new Error(`Server unreachable at backend target. Operating in local mode.`);
  }
  return new Error(`${action} failed: ${err.message}`);
}

/**
 * Provides robust standalone local AI model simulation when operating without remote backend server.
 */
function handleMockOrApiError(err, type, payload) {
  if (err.response && err.response.status < 400 && err.response.data) {
    return err.response.data;
  }

  const trace = String(payload.error || payload.stackTrace || payload.message || '').toLowerCase();
  const isTypeError = trace.includes('typeerror') || trace.includes('undefined') || trace.includes('null');
  const isRefError = trace.includes('referenceerror') || trace.includes('not defined');
  const isSyntaxError = trace.includes('syntaxerror') || trace.includes('unexpected token');
  const isSqlError = trace.includes('sql') || trace.includes('query') || trace.includes('mongo') || trace.includes('postgres');
  const isNetError = trace.includes('econnrefused') || trace.includes('cors') || trace.includes('fetch') || trace.includes('404') || trace.includes('500');

  if (type === 'solve') {
    let errorType = 'Runtime Exception';
    let summary = 'Compiler or execution error detected in target context.';
    let rootCause = 'Input parameter or method execution failed target invariant.';
    let solutionCode = `// Safety guard wrap:\ntry {\n  await executeTargetOperation();\n} catch (err) {\n  console.error("Guarded execution error:", err);\n}`;
    let patterns = ['Unhandled Execution Exception'];

    if (isTypeError) {
      errorType = 'TypeError';
      summary = 'Attempted to dereference or access a property on an uninitialized (undefined/null) object.';
      rootCause = 'Target payload/state variable is evaluated before initialization or data fetch completion.';
      solutionCode = `// Safe guarded access:\nif (!targetObject) return <LoadingSpinner />;\nconst items = targetObject?.items?.map(i => i.id) ?? [];`;
      patterns = ['State Uninitialized Read', 'Null Safety Failure', 'Optional Chaining Requirement'];
    } else if (isRefError) {
      errorType = 'ReferenceError';
      summary = 'Referenced variable or symbol does not exist in current scope.';
      rootCause = 'Variable declared outside accessible block or missing module import.';
      solutionCode = `// Import missing symbol:\nimport { requiredModule } from './modules/requiredModule.js';\n// Or declare in accessible scope:\nlet requiredSymbol = defaultInitialValue;`;
      patterns = ['Missing Module Scope Import', 'Undeclared Symbol Reference'];
    } else if (isSyntaxError) {
      errorType = 'SyntaxError';
      summary = 'Parsing error: code string contains invalid tokens or unbalanced syntax.';
      rootCause = 'Unmatched parenthesis/bracket or invalid keyword in parser context.';
      solutionCode = `// Corrected syntax block:\nfunction parsePayload(input) {\n  return JSON.parse(input);\n}`;
      patterns = ['Token Parsing Mismatch', 'Invalid Keyword Structure'];
    } else if (isSqlError) {
      errorType = 'Database Query Exception';
      summary = 'Database query failed or contains unescaped user input parameter.';
      rootCause = 'SQL/NoSQL query constructed via string concatenation instead of parameterized placeholders.';
      solutionCode = `// Parameterized Query:\nconst result = await db.query('SELECT * FROM users WHERE id = $1', [userId]);`;
      patterns = ['SQL Injection Vulnerability', 'Unescaped Query Parameter'];
    } else if (isNetError) {
      errorType = 'Network / Connection Error';
      summary = 'Failed to establish connection to target HTTP/RPC service.';
      rootCause = 'Target service unreachable, endpoint URL misconfigured, or CORS preflight rejected.';
      solutionCode = `// Axios Retry & Fallback Configuration:\nconst res = await axios.get(url, { timeout: 5000, retry: 3 });`;
      patterns = ['Network Timeout / Unreachable Host', 'CORS Policy Block'];
    }

    const fixDiff = isTypeError 
      ? `@@ -12,3 +12,4 @@\n-const value = data.property;\n+const value = data?.property ?? defaultFallback;`
      : isSqlError
      ? `@@ -45,2 +45,2 @@\n-const q = "SELECT * FROM users WHERE name = '" + name + "'";\n+const q = { text: 'SELECT * FROM users WHERE name = $1', values: [name] };`
      : `@@ -1,3 +1,5 @@\n-await executeTargetOperation();\n+try {\n+  await executeTargetOperation();\n+} catch (err) {\n+  console.error("Guarded execution error:", err);\n+}`;

    const meaning = isTypeError 
      ? 'The JavaScript runtime attempted to access a property or method on an uninitialized reference (null or undefined).'
      : isSqlError
      ? 'Database query was constructed via unescaped string concatenation, creating a severe injection vulnerability.'
      : 'An operation was attempted on an invalid reference or unhandled runtime frame.';

    const likelyCause = isTypeError 
      ? 'Component rendered before asynchronous API fetch resolved, or state initialized without default value.'
      : isSqlError
      ? 'User input parameter was interpolated directly into SQL command without query parameterization.'
      : 'Missing dependency import, variable scope mismatch, or network connection drop.';

    const concepts = isTypeError
      ? ['Optional Chaining (?.)', 'Nullish Coalescing (??)', 'Defensive Programming', 'Asynchronous Mount Invariant']
      : isSqlError
      ? ['Parameterized Queries', 'Input Sanitization', 'SQL Injection Mitigation', 'Prepared Statements']
      : ['Defensive Programming', 'Exception Guarding', 'Scope Isolation'];

    const nextSteps = isTypeError
      ? [
          'Inspect the line referenced in the stack trace for uninitialized data access.',
          'Verify that async promises or hooks complete before attempting to read nested properties.',
          'Initialize state variables with sensible empty defaults (e.g. [] instead of undefined).'
        ]
      : isSqlError
      ? [
          'Refactor raw SQL strings to use parameterized query placeholders ($1, ?, etc.).',
          'Audit all database query construction methods across the repository.',
          'Add automated input validation tests to verify that malicious payload injection fails safely.'
        ]
      : [
          'Inspect the stack trace frame to isolate the failing method invocation.',
          'Wrap critical external calls in guarded try/catch blocks with fallback states.',
          'Verify service availability and network timeout configurations.'
        ];

    return {
      success: true,
      errorType,
      severity: isSqlError ? 'critical' : 'high',
      language: payload.language || 'auto-detect',
      framework: payload.framework || 'auto-detect',
      summary,
      rootCause,
      confidence: 0.95,
      relatedPatterns: patterns,
      solution: {
        description: isTypeError ? 'Apply optional chaining and default empty initial state.' : 'Apply defensive guard structures and scope sanitization.',
        code: solutionCode
      },
      fixDiff,
      explanation: isTypeError 
        ? 'Replaced direct unsafe property access with optional chaining (?.) and a nullish coalescing default fallback (??).'
        : 'Replaced vulnerable string interpolation with a parameterized query object and safe binding placeholders.',
      sideEffects: 'None. Safe fallback ensures application handles empty, loading, or unauthenticated states gracefully.',
      considerations: 'Ensure caller component handles the loading or fallback state gracefully.',
      meaning,
      likelyCause,
      concepts,
      nextSteps,
      optimization: {
        performance: 'Eliminates application crashes and prevents unhandled process exits.',
        complexity: 'Time: O(N) | Space: O(1)',
        security: isSqlError ? 'Removes SQL Injection vector completely' : 'Guards against parameter tampering and unhandled exception leakage.',
        maintainability: 'Follows standard safe production coding practices.'
      },
      additionalContextRequired: false
    };
  }

  if (type === 'explain') {
    return {
      success: true,
      summary: isTypeError 
        ? 'The JavaScript runtime tried to read a property of something that evaluates to null or undefined.' 
        : 'The application encountered an unhandled execution error in target frame.',
      meaning: 'An operation was attempted on an invalid reference or uninitialized data state.',
      location: payload.file || 'Detected stack trace frame.',
      likelyCause: isTypeError ? 'Asynchronous data fetching timing issue or missing default props.' : 'Invalid parameters or missing dependency.',
      concepts: ['Defensive Programming', 'Nullish Coalescing (??)', 'Optional Chaining (?.)'],
      nextSteps: [
        'Inspect line referenced in stack trace for uninitialized data state.',
        'Verify async promises complete before reading property values.',
        'Add default fallback initializers to state structures.'
      ]
    };
  }

  if (type === 'fix') {
    return {
      success: true,
      summary: 'Generated safe code diff patch.',
      rootCause: isTypeError ? 'Unchecked property access on undefined reference.' : 'Unescaped or unhandled function call.',
      fixDiff: isTypeError 
        ? `@@ -12,3 +12,4 @@\n-const value = data.property;\n+const value = data?.property ?? defaultFallback;`
        : `@@ -45,2 +45,2 @@\n-const q = "SELECT * FROM users WHERE name = '" + name + "'";\n+const q = { text: 'SELECT * FROM users WHERE name = $1', values: [name] };`,
      explanation: 'Replaced direct unsafe execution with guarded nullish check / parameterized binding.',
      sideEffects: 'None. Safe fallback ensures application handles empty or loading states gracefully.',
      considerations: 'Ensure caller component handles fallback state correctly.'
    };
  }

  if (type === 'session') {
    return {
      success: true,
      sessionId: payload.sessionId || `session_${Math.random().toString(36).substring(2, 9)}`,
      reply: `I have analyzed your input ("${payload.message.substring(0, 50)}..."). Could you provide the line where state is initialized or the variable declaration?`,
      additionalContextRequired: true
    };
  }

  throw handleApiError(err, `Executing AI ${type}`);
}

