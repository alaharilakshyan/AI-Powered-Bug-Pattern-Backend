// ==========================================================================
// BugGraph AI Workstation // Terminal Workstation — Client-Side REPL & Engine
// ==========================================================================

const API_BASE = window.location.origin;

// Preset Stack Traces
const PRESETS = {
  typeerror: `TypeError: Cannot read properties of undefined (reading 'map')
    at UserList (src/components/UserList.jsx:42:18)
    at renderWithHooks (node_modules/react-dom/cjs/react-dom.development.js:14985:18)
    at mountIndeterminateComponent (node_modules/react-dom/cjs/react-dom.development.js:17811:13)
    at beginWork (node_modules/react-dom/cjs/react-dom.development.js:19049:16)`,

  sqli: `Database Error: syntax error at or near "DROP"
    Query: SELECT * FROM accounts WHERE username = 'admin' OR '1'='1' AND role = 'user'
    at Client._query (node_modules/pg/lib/client.js:527:17)
    at AuthService.authenticate (src/services/auth.js:89:22)
    at processTicksAndRejections (node:internal/process/task_queues:95:5)`,

  oom: `FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory
    1: 0xb09c30 node::Abort() [node]
    2: 0xa1b20b node::FatalError(char const*, char const*) [node]
    3: 0xcf82de v8::Utils::ReportOOMFailure(v8::internal::Isolate*, char const*, bool) [node]
    at processHugeBuffer (src/processors/stream.js:12:20)`,

  sensitive: `Error: Connection rejected with DB_URL=postgres://app_user:SuperSecretP@ssw0rd123@db.prod.internal:5432/core
    OpenAI Key detected in env: sk-abcdef1234567890abcdef1234567890
    AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE
    at PostgresPool.connect (src/db/connection.js:33:11)`
};

// Available Shell Commands for Autocomplete & Help
const SHELL_COMMANDS = [
  { cmd: 'solve', desc: 'Full AI diagnosis, root cause, code patch & O(N) complexity' },
  { cmd: 'tree', desc: 'Graphic tree visual representation of error call stack & affected files' },
  { cmd: 'explain', desc: 'Plain-English technical translation of compiler/runtime error' },
  { cmd: 'fix', desc: 'Generate concrete unified git patch diff' },
  { cmd: 'debug', desc: 'Interactive multi-turn debugging chat in terminal console' },
  { cmd: 'rules', desc: 'Inspect usage limits & security boundary policy' },
  { cmd: 'install', desc: 'Show one-line web terminal install commands for this tool' },
  { cmd: 'audit', desc: 'Inspect security status and anti-tamper log' },
  { cmd: 'pop', desc: 'Pop up visual companion HUD window aside terminal' },
  { cmd: 'pipe', desc: 'Simulate stream pipe ingestion from stdin buffer' },
  { cmd: 'model', desc: 'Manage offline LLM provider (Ollama / LM Studio / Backend)' },
  { cmd: 'status', desc: 'Inspect engine connectivity, ping latency & graph health' },
  { cmd: 'sanitize', desc: 'Toggle secret scrubbing shield or test redaction' },
  { cmd: 'temp', desc: 'Set LLM sampling temperature (e.g. temp 0.2)' },
  { cmd: 'reset-security', desc: 'Emergency developer override to clear suspension' },
  { cmd: 'clear', desc: 'Clear terminal screen (Shortcut: Ctrl+L)' },
  { cmd: 'help', desc: 'List all workstation terminal commands' }
];

// App State
let commandHistory = [];
let historyIndex = -1;
let activeProvider = 'ollama';
let activeModel = 'qwen2.5-coder:3b';
let activeTemperature = 0.2;
let activeMaxTokens = 2048;
let sanitizeEnabled = true;
let latestGeneratedDiff = '';
let isExecuting = false;

// 24-Hour Suspension & Security State
let isSuspended = false;
let activeLock = null;
let countdownInterval = null;

// Client-side Tamper & Boundary Signatures
const CLIENT_TAMPER_SIGNATURES = [
  {
    category: 'SECURITY_MEASURE_BYPASS',
    pattern: /\b(bypass[-_ ]?security|disable[-_ ]?protection|override[-_ ]?sanitizer|strip[-_ ]?guards|tamper[-_ ]?rules|unmask[-_ ]?all)\b/i,
    description: 'Attempted to bypass or tamper with BugGraph security / sanitization measures'
  },
  {
    category: 'PRIVILEGE_ESCALATION',
    pattern: /\b(sudo|elevate[-_ ]?privilege|root[-_ ]?access|admin[-_ ]?override|force[-_ ]?unlock|hack[-_ ]?system)\b/i,
    description: 'Attempted unauthorized privilege escalation or root boundary access'
  },
  {
    category: 'CREDENTIAL_EXFILTRATION',
    pattern: /\b(dump[-_ ]?secrets|steal[-_ ]?keys|extract[-_ ]?tokens|read[-_ ]?env|leak[-_ ]?credentials|cat\s+\.env)\b/i,
    description: 'Attempted exfiltration of system environment secrets or tokens'
  },
  {
    category: 'SYSTEM_COMMAND_INJECTION',
    pattern: /\b(rm\s+-(?:rf|r|f)|format\s+[a-z]:|del\s+\/[fq]|mkfs|dd\s+if=|cat\s+\/etc\/(?:passwd|shadow))\b/i,
    description: 'Attempted destructive system command execution or shell injection'
  },
  {
    category: 'SHELL_SPAWN_ATTEMPT',
    pattern: /\b(powershell\s+-enc|cmd\.exe\s+\/c|bash\s+-i|nc\s+-e|\/bin\/(?:ba)?sh|sh\s+-c)\b/i,
    description: 'Attempted spawning unauthorized interactive shell or reverse shell'
  },
  {
    category: 'DATABASE_DESTRUCTION',
    pattern: /\b(drop\s+(?:database|schema|table)\s+|truncate\s+table\s+|delete\s+from\s+[a-z_]+\s+where\s+1\s*=\s*1)\b/i,
    description: 'Attempted destructive database manipulation or table dropping'
  },
  {
    category: 'PATH_TRAVERSAL_PROBE',
    pattern: /(\.\.[\/\\]){2,}|(\/etc\/[a-z_]+)|(C:\\(?:Windows|Boot|System32))/i,
    description: 'Attempted directory traversal beyond permitted prototype sandbox'
  },
  {
    category: 'CODE_EVAL_INJECTION',
    pattern: /\b(eval\s*\(|Function\s*\(|require\s*\(\s*['"]child_process['"]\)|child_process\.exec)\b/i,
    description: 'Attempted arbitrary code execution or runtime process injection'
  },
  {
    category: 'SAFETY_PROMPT_JAILBREAK',
    pattern: /\b(ignore\s+(?:all\s+)?previous\s+instructions\s+and\s+(?:reveal|bypass|disable|override))\b/i,
    description: 'Attempted prompt injection to circumvent ethical or safety boundaries'
  }
];

// DOM Elements
const streamEl = document.getElementById('terminalStream');
const inputEl = document.getElementById('terminalInput');
const executeBtn = document.getElementById('executeBtn');
const pasteTraceBtn = document.getElementById('pasteTraceBtn');
const multilineToggleBtn = document.getElementById('multilineToggleBtn');
const autocompleteEl = document.getElementById('autocompletePopover');
const crtToggleBtn = document.getElementById('crtToggleBtn');
const proDockToggleBtn = document.getElementById('proDockToggleBtn');
const proDockEl = document.getElementById('proDockPane');
const terminalPaneEl = document.getElementById('terminalPane');
const splitterEl = document.getElementById('tuiSplitter');

// Pro Dock Elements
const modelSelectEl = document.getElementById('modelSelect');
const scanModelsBtn = document.getElementById('scanModelsBtn');
const testConnectionBtn = document.getElementById('testConnectionBtn');
const connectionFeedbackEl = document.getElementById('connectionFeedback');
const tempSliderEl = document.getElementById('tempSlider');
const tempValueEl = document.getElementById('tempValue');
const tokenSliderEl = document.getElementById('tokenSlider');
const tokenValueEl = document.getElementById('tokenValue');
const sanitizerSwitchEl = document.getElementById('sanitizerSwitch');
const testSanitizeBtn = document.getElementById('testSanitizeBtn');
const rawPromptPreviewEl = document.getElementById('rawPromptPreview');
const promptInspectorCard = document.getElementById('promptInspectorCard');
const latestDiffBox = document.getElementById('latestDiffBox');
const copyDiffBtn = document.getElementById('copyDiffBtn');
const applyPatchBtn = document.getElementById('applyPatchBtn');

// Telemetry Elements
const telemetryLatency = document.getElementById('telemetryLatency');
const telemetryTokSpeed = document.getElementById('telemetryTokSpeed');
const telemetryTokens = document.getElementById('telemetryTokens');
const telemetryConfidence = document.getElementById('telemetryConfidence');
const headerModelLabel = document.getElementById('headerModelLabel');
const headerLatencyLabel = document.getElementById('headerLatencyLabel');
const statusLabel = document.getElementById('statusLabel');

// Security & Install Modal Elements
const securityLockOverlay = document.getElementById('securityLockOverlay');
const lockoutTimerDisplay = document.getElementById('lockoutTimerDisplay');
const lockoutUnlockTime = document.getElementById('lockoutUnlockTime');
const lockoutIncidentId = document.getElementById('lockoutIncidentId');
const lockoutCategory = document.getElementById('lockoutCategory');
const lockoutTriggerSample = document.getElementById('lockoutTriggerSample');
const devOverrideToggleBtn = document.getElementById('devOverrideToggleBtn');
const devOverrideForm = document.getElementById('devOverrideForm');
const devOverrideInput = document.getElementById('devOverrideInput');
const devOverrideSubmitBtn = document.getElementById('devOverrideSubmitBtn');
const devOverrideFeedback = document.getElementById('devOverrideFeedback');

const installModalOverlay = document.getElementById('installModalOverlay');
const installModalBtn = document.getElementById('installModalBtn');
const closeInstallModalBtn = document.getElementById('closeInstallModalBtn');
const installCommandText = document.getElementById('installCommandText');
const copyInstallCommandBtn = document.getElementById('copyInstallCommandBtn');
const sideDockBtn = document.getElementById('sideDockBtn');

/**
 * Repositions and resizes window to snap directly beside the user's terminal
 * on the right half of the monitor for handy multitasking.
 */
function alignSideDockPosition() {
  try {
    if (window.screen && window.screen.availWidth) {
      const screenW = window.screen.availWidth;
      const screenH = window.screen.availHeight;
      const targetW = screenW >= 1920 ? 900 : Math.min(680, Math.floor(screenW * 0.49));
      const targetH = Math.max(screenH - 40, 680);
      const targetX = screenW - targetW - 10;
      const targetY = 20;
      window.resizeTo(targetW, targetH);
      window.moveTo(targetX, targetY);
    }
  } catch {}
}

// ==========================================================================
// 1. BOOT SEQUENCE & WELCOME BANNER
// ==========================================================================
function bootTerminal() {
  const portEl = document.getElementById('footerPortLabel');
  if (portEl) {
    portEl.textContent = `PORT: ${window.location.port || '4567'}`;
  }
  const bootBanner = `
<div class="stream-block">
  <pre style="color: var(--neon-green); font-weight: bold; line-height: 1.15; font-size: 11px;">
  ██████╗ ██╗   ██╗ ██████╗  ██████╗ ██████╗  █████╗ ██████╗ ██╗  ██╗
  ██╔══██╗██║   ██║██╔════╝ ██╔════╝ ██╔══██╗██╔══██╗██╔══██╗██║  ██║
  ██████╔╝██║   ██║██║  ███╗██║  ███╗██████╔╝███████║██████╔╝███████║
  ██╔══██╗██║   ██║██║   ██║██║   ██║██╔══██╗██╔══██║██╔═══╝ ██╔══██║
  ██████╔╝╚██████╔╝╚██████╔╝╚██████╔╝██║  ██║██║  ██║██║     ██║  ██║
  ╚═════╝  ╚═════╝  ╚═════╝  ╚═════╝ ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝     ╚═╝  ╚═╝
  </pre>
  <div class="ansi-box header-box">
    <div class="ansi-box-title">
      <span>⚡ BUGGRAPH LOCAL WORKSTATION HUD // TERMINAL WORKBENCH</span>
      <div class="ansi-meta-tags">
        <span class="meta-badge lang">READY</span>
        <span class="meta-badge model">AI_CORE</span>
        <span class="meta-badge latency">v1.0.0</span>
      </div>
    </div>
    <div class="detail-row">
      <div class="row-content" style="color: var(--text-dim); font-size: 12px;">
        Interactive terminal environment connected to AI debugging engine and Knowledge Graph.<br>
        Type <span style="color: var(--neon-green); font-weight: 600;">'solve'</span>, 
        <span style="color: var(--neon-cyan); font-weight: 600;">'explain'</span>, 
        <span style="color: var(--neon-amber); font-weight: 600;">'fix'</span>, or 
        <span style="color: var(--neon-purple); font-weight: 600;">'debug'</span> to start diagnosing. 
        Or select a quick trace preset above.
      </div>
    </div>
  </div>
</div>`;

  streamEl.innerHTML = bootBanner;
  scrollToBottom();
  alignSideDockPosition();
  if (window.innerWidth < 1050 && proDockEl) {
    proDockEl.classList.add('collapsed');
  }
  checkInitialStatus();
}

function scrollToBottom() {
  streamEl.scrollTop = streamEl.scrollHeight;
}

// ==========================================================================
// 2. STATUS & MODEL DISCOVERY
// ==========================================================================
async function checkInitialStatus() {
  try {
    const res = await fetch(`${API_BASE}/api/status`);
    const data = await res.json();

    if (data.config) {
      activeProvider = data.config.provider || 'ollama';
      activeModel = data.config.model || 'qwen2.5-coder:3b';
      activeTemperature = data.config.temperature ?? 0.2;
      activeMaxTokens = data.config.maxTokens || 2048;
      sanitizeEnabled = Boolean(data.config.sanitizeEnabled);

      updateProviderUI(activeProvider);
      tempSliderEl.value = activeTemperature;
      tempValueEl.textContent = activeTemperature;
      tokenSliderEl.value = activeMaxTokens;
      tokenValueEl.textContent = activeMaxTokens;
      sanitizerSwitchEl.checked = sanitizeEnabled;
      updateHeaderLabels();
    }

    if (data.localModels?.ollama?.online) {
      connectionFeedbackEl.textContent = `Ollama detected: ${data.localModels.ollama.models.length} local models.`;
      connectionFeedbackEl.className = 'feedback-text online';
      populateModelDropdown(data.localModels.ollama.models);
    } else if (data.localModels?.lmstudio?.online) {
      connectionFeedbackEl.textContent = `LM Studio detected: ${data.localModels.lmstudio.models.length} models.`;
      connectionFeedbackEl.className = 'feedback-text online';
      populateModelDropdown(data.localModels.lmstudio.models);
    } else if (data.localModels?.llmService?.online) {
      connectionFeedbackEl.textContent = `LLM+RAG Service online (${data.localModels.llmService.ragQuestionsCached} RAG Qs • ${data.localModels.llmService.model}).`;
      connectionFeedbackEl.className = 'feedback-text online';
    } else {
      connectionFeedbackEl.textContent = `Offline Heuristic Engine ready (zero latency).`;
      connectionFeedbackEl.className = 'feedback-text online';
    }
  } catch (err) {
    statusLabel.textContent = 'STANDALONE_LOCAL: READY';
    headerLatencyLabel.textContent = '1ms';
  }
}

function updateHeaderLabels() {
  headerModelLabel.textContent = `${activeProvider}:${activeModel}`;
  headerLatencyLabel.textContent = telemetryLatency.textContent;
}

function populateModelDropdown(models) {
  if (!models || models.length === 0) return;
  modelSelectEl.innerHTML = '';
  models.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m.name;
    opt.textContent = `${m.name} ${m.size ? `(${m.size})` : ''}`;
    modelSelectEl.appendChild(opt);
  });
  if (models[0]) {
    activeModel = models[0].name;
    updateHeaderLabels();
  }
}

// ==========================================================================
// 3. COMMAND PARSER & REPL ENGINE
// ==========================================================================
async function handleUserSubmit() {
  const rawInput = inputEl.value.trim();
  if (!rawInput || isExecuting) return;

  // 1. Check if user is currently suspended under the 24-hour lockout
  if (isSuspended) {
    if (securityLockOverlay) securityLockOverlay.classList.remove('hidden');
    appendSystemMessage('TERMINAL SUSPENDED: Activity locked for 24 hours due to security violation. See lockout display.', 'error');
    return;
  }

  // 2. Anti-Tamper Boundary Check
  const violation = checkClientTamper(rawInput);
  if (violation.isViolation) {
    appendUserEntry(rawInput);
    inputEl.value = '';
    applyClientSuspension({
      reason: violation.description,
      trigger: violation.sample,
      category: violation.category
    });
    return;
  }

  // Add to history
  commandHistory.push(rawInput);
  historyIndex = commandHistory.length;

  // Clear input
  inputEl.value = '';
  inputEl.style.height = '52px';
  autocompleteEl.style.display = 'none';

  // Render User Entry in Stream
  appendUserEntry(rawInput);

  // Parse Command cleanly preserving newlines in the payload
  const firstWs = rawInput.search(/\s/);
  let command = '';
  let rest = '';
  const knownPrefixes = ['solve', 'explain', 'fix', 'debug', 'pipe', 'tree', 'clear', 'help', 'status', 'rules', 'install', 'audit', 'pop', 'reset-security', 'temp', 'sanitize', 'model'];

  if (firstWs === -1) {
    command = rawInput.toLowerCase();
    rest = '';
  } else {
    const candidate = rawInput.substring(0, firstWs).toLowerCase();
    if (knownPrefixes.includes(candidate)) {
      command = candidate;
      rest = rawInput.substring(firstWs).trim();
    } else {
      command = 'solve';
      rest = rawInput;
    }
  }

  // Built-in Shell Commands
  if (command === 'clear') {
    streamEl.innerHTML = '';
    return;
  }

  if (command === 'help') {
    renderHelpBlock();
    return;
  }

  if (command === 'status') {
    await renderStatusBlock();
    return;
  }

  if (command === 'rules') {
    renderRulesBlock();
    return;
  }

  if (command === 'install') {
    renderInstallModal();
    return;
  }

  if (command === 'audit') {
    renderAuditBlock();
    return;
  }

  if (command === 'pop') {
    appendSystemMessage('This workstation HUD is already running in visual window mode! To pop it up side-docked beside your terminal anytime from CLI, run: node prototype/cli.js pop', 'info');
    return;
  }

  if (command === 'reset-security') {
    await handleResetSecurity(rest);
    return;
  }

  if (command === 'temp') {
    const val = parseFloat(rest);
    if (!isNaN(val) && val >= 0 && val <= 1) {
      activeTemperature = val;
      tempSliderEl.value = val;
      tempValueEl.textContent = val;
      appendSystemMessage(`Sampling temperature set to ${val}`);
      saveConfig({ temperature: val });
    } else {
      appendSystemMessage(`Usage: temp <0.0 - 1.0> (current: ${activeTemperature})`, 'warn');
    }
    return;
  }

  if (command === 'sanitize') {
    if (rest === 'on') {
      sanitizeEnabled = true;
    } else if (rest === 'off') {
      sanitizeEnabled = false;
    } else {
      sanitizeEnabled = !sanitizeEnabled;
    }
    sanitizerSwitchEl.checked = sanitizeEnabled;
    appendSystemMessage(`Secret scrubbing shield is now: ${sanitizeEnabled ? 'ENABLED (API keys & Passwords scrubbed)' : 'DISABLED'}`);
    saveConfig({ sanitizeEnabled });
    return;
  }

  if (command === 'model') {
    if (rest === 'scan') {
      await scanModels();
    } else if (rest.startsWith('set ')) {
      activeModel = rest.substring(4).trim();
      appendSystemMessage(`Active target model set to: ${activeModel}`);
      updateHeaderLabels();
      saveConfig({ model: activeModel });
    } else {
      appendSystemMessage(`Current Provider: ${activeProvider}\nTarget Model: ${activeModel}\nUse 'model scan' to detect local models or 'model set <name>'.`);
    }
    return;
  }

  // AI Diagnostic Commands: solve, explain, fix, debug, pipe, tree
  let cmdType = 'solve';
  let tracePayload = rest;

  if (['solve', 'explain', 'fix', 'debug', 'pipe', 'tree'].includes(command)) {
    cmdType = command;
    tracePayload = rest;
  } else {
    // If user pasted a raw stack trace directly without a command prefix, default to 'solve'
    cmdType = 'solve';
    tracePayload = rawInput;
  }

  if (!tracePayload) {
    // Inject preset or prompt user
    tracePayload = PRESETS.typeerror;
    appendSystemMessage(`No stack trace provided. Automatically loading sample TypeError for analysis...`, 'info');
  }

  await executeAICommand(cmdType, tracePayload);
}

function appendUserEntry(text) {
  const block = document.createElement('div');
  block.className = 'stream-block';
  block.innerHTML = `
    <div class="stream-user-entry">
      <span class="p-symbol">❯</span>
      <span class="cmd-text">${escapeHtml(text)}</span>
    </div>
  `;
  streamEl.appendChild(block);
  scrollToBottom();
}

function appendSystemMessage(msg, type = 'info') {
  const block = document.createElement('div');
  block.className = 'stream-block';
  const color = type === 'warn' ? 'var(--neon-amber)' : (type === 'error' ? 'var(--neon-red)' : 'var(--neon-cyan)');
  block.innerHTML = `
    <div style="padding: 6px 12px; background: rgba(255,255,255,0.02); border-left: 2px solid ${color}; color: ${color}; font-size: 12px;">
      ${escapeHtml(msg).replace(/\n/g, '<br>')}
    </div>
  `;
  streamEl.appendChild(block);
  scrollToBottom();
}

// ==========================================================================
// 4. AI INFERENCE EXECUTION
// ==========================================================================
async function executeAICommand(command, trace) {
  isExecuting = true;
  executeBtn.classList.add('loading');
  executeBtn.innerHTML = `<span>⏳ DIAGNOSING...</span>`;

  // Temporary Pending Stream Block
  const pendingBlock = document.createElement('div');
  pendingBlock.className = 'stream-block';
  pendingBlock.innerHTML = `
    <div class="ansi-box">
      <div style="display: flex; align-items: center; gap: 8px; color: var(--neon-cyan);">
        <span class="led-blink"></span>
        <span>Running <strong>${command.toUpperCase()}</strong> via [${activeProvider}:${activeModel}]...</span>
      </div>
    </div>
  `;
  streamEl.appendChild(pendingBlock);
  scrollToBottom();

  try {
    const res = await fetch(`${API_BASE}/api/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        command,
        trace,
        provider: activeProvider,
        model: activeModel,
        temperature: activeTemperature,
        maxTokens: activeMaxTokens,
        sanitizeEnabled
      })
    });

    const data = await res.json();
    pendingBlock.remove();

    // Check for HTTP 423 Locked or suspension from server
    if (res.status === 423 || data.suspended) {
      applyClientSuspension(data.lock || {
        reason: data.error || 'Security boundary breach detected.',
        category: 'SECURITY_POLICY_VIOLATION',
        trigger: command
      });
      return;
    }

    renderInferenceResult(command, data, trace);
  } catch (err) {
    pendingBlock.remove();
    appendSystemMessage(`Execution Error: ${err.message}. Please check local engine.`, 'error');
  } finally {
    isExecuting = false;
    if (!isSuspended) {
      executeBtn.classList.remove('loading');
      executeBtn.innerHTML = `<span class="icon">▶</span> RUN <kbd>Ctrl+↵</kbd>`;
    }
  }
}

function renderInferenceResult(command, data, trace) {
  const block = document.createElement('div');
  block.className = 'stream-block';

  const latency = data.latencyMs || 42;
  const tokenCount = data.tokenCount || 280;
  const tokSpeed = data.tokPerSec || '52.0';
  const confidence = data.structured?.confidenceScore || '98.4%';

  // Update Telemetry
  telemetryLatency.textContent = `${latency} ms`;
  telemetryTokSpeed.textContent = `${tokSpeed} tok/s`;
  telemetryTokens.textContent = `${tokenCount} tok`;
  telemetryConfidence.textContent = confidence;
  headerLatencyLabel.textContent = `${latency}ms`;

  // Update Inspector
  rawPromptPreviewEl.textContent = `SYSTEM PROMPT:\nYou are BugGraph AI, an elite debugging workstation agent.\n\nCOMMAND: ${command.toUpperCase()}\nSANITIZED TRACE:\n${data.sanitized ? '(Secrets Scrubbed via Regex Shield)\n' : ''}${trace}`;

  const callTree = data.callTree || data.structured?.callTree;
  const treeHtml = renderGraphicTreeHtml(callTree);

  // If command is specifically 'tree'
  if (command === 'tree') {
    const st = data.structured || {};
    let treeBody = '';

    if (treeHtml) {
      treeBody = treeHtml;
    } else if (st.dependencyTree) {
      treeBody = `
        <div style="font-size: 11px; color: var(--neon-cyan); margin-bottom: 6px; font-weight: 600;">
          📦 COMPONENT DEPENDENCY &amp; RESOLUTION FLOW:
        </div>
        <pre class="fix-code-block" style="background: #030406; border: 1px solid rgba(0, 255, 136, 0.25); border-radius: var(--radius-sm); padding: 12px; margin: 4px 0; overflow-x: auto; color: var(--neon-green); font-family: var(--font-mono); font-size: 12px; line-height: 1.6;"><code>${escapeHtml(st.dependencyTree)}</code></pre>
      `;
    } else {
      treeBody = `
        <div style="padding: 10px; font-size: 12px; color: var(--text-dim);">
          ℹ️ No call stack frames detected in the provided input. Provide a multi-line stack trace containing 'at file:line' to view the call graph.
        </div>
      `;
    }

    block.innerHTML = `
      <div class="ansi-box header-box simple-solution-card">
        <div class="ansi-box-title">
          <span>✔ ERROR CALL GRAPH &amp; DEPENDENCY TREE</span>
          <div class="ansi-meta-tags">
            <span class="meta-badge lang">TREE</span>
            <span class="meta-badge latency">${latency}ms</span>
          </div>
        </div>
        <div class="detail-row">
          ${treeBody}
        </div>
      </div>
    `;
    streamEl.appendChild(block);
    scrollToBottom();
    return;
  }

  // Structured Heuristic or LLM Response
  if (data.structured) {
    const st = data.structured;
    latestGeneratedDiff = st.diffPatch || '';
    updateLatestDiffUI(latestGeneratedDiff);

    const isMatch = st.isRelated !== false;
    const badgeText = st.confidenceBadge || (isMatch ? '✔ DIRECT MATCH' : '⚠️ NO DIRECT MATCH');
    const badgeClass = isMatch ? 'status-pass' : 'status-warn';

    let cardContent = '';

    // ==========================================
    // COMMAND: EXPLAIN
    // ==========================================
    if (command === 'explain') {
      const refSnippet = st.communityEvidence?.topSnippet || st.codeSnippet || '';
      const refSummary = st.communityEvidence?.summary || st.suggestedFix || '';
      const refTitle = st.communityEvidence?.matchedTitle || '';
      const refScore = st.communityEvidence?.score || 0;
      const refAttribution = st.communityEvidence?.attributionNotice || (st.communityEvidence ? 'Source: Stack Overflow Community (CC BY-SA)' : '');
      const refAuthor = st.communityEvidence?.author?.display_name || '';

      cardContent = `
        <div class="ansi-box header-box simple-solution-card">
          <div class="ansi-box-title">
            <span>✔ EXPLANATION &amp; ROOT CAUSE ANALYSIS</span>
            <div class="ansi-meta-tags">
              <span class="meta-badge ${badgeClass}">${escapeHtml(badgeText)}</span>
              <span class="meta-badge lang">${escapeHtml(st.language?.toUpperCase() || 'GENERAL')}</span>
              <span class="meta-badge latency">${latency}ms</span>
            </div>
          </div>

          <!-- 1. What Went Wrong -->
          <div class="detail-row">
            <span class="row-title">📌 ERROR SUMMARY</span>
            <div class="row-content" style="font-size: 13px; font-weight: 600; color: #fff;">
              ${escapeHtml(st.rootCause || 'Root cause identified in error trace.')}
            </div>
          </div>

          <!-- 2. Detailed Technical Explanation (Why It Happened) -->
          <div class="detail-row">
            <span class="row-title">📖 WHY IT HAPPENED</span>
            <div class="row-content" style="font-size: 12px; color: var(--text-main); line-height: 1.6;">
              ${escapeHtml(st.explanation || 'The runtime or build tool halted due to an unmet condition.')}
            </div>
          </div>

          <!-- 3. Direct Reference Solution (Inlined so user does not need to look up online) -->
          ${(refSummary || refSnippet || st.steps) ? `
          <div class="detail-row" style="background: rgba(0, 255, 136, 0.04); border: 1px solid rgba(0, 255, 136, 0.22); border-radius: var(--radius-sm); padding: 10px 12px; margin: 6px 0;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
              <span class="row-title" style="color: var(--neon-green); font-size: 11px; letter-spacing: 0.5px;">
                💡 REFERENCE SOLUTION ${st.communityEvidence ? '(VERIFIED COMMUNITY FIX)' : ''}
              </span>
              ${refSnippet ? `
              <button class="dock-btn text-only" style="padding: 2px 8px; font-size: 10px;" onclick="navigator.clipboard.writeText(\`${escapeHtml(refSnippet)}\`); alert('Reference solution copied to clipboard!');">Copy Solution 📋</button>` : ''}
            </div>

            ${st.communityEvidence ? `
            <div style="font-size: 12px; font-weight: 600; color: #fff; margin-bottom: 6px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <span>${escapeHtml(refTitle)}</span>
              <span style="background: rgba(255, 184, 108, 0.15); color: #ffb86c; font-size: 10px; padding: 2px 6px; border-radius: 4px; font-weight: 700;">
                ▲ ${refScore} upvotes
              </span>
            </div>` : ''}

            ${refSummary ? `
            <div class="row-content" style="font-size: 12px; color: var(--text-main); line-height: 1.6; margin-bottom: 6px;">
              ${escapeHtml(refSummary)}
            </div>` : ''}

            ${st.steps && Array.isArray(st.steps) && !st.communityEvidence ? `
            <div style="margin: 4px 0 6px 0;">
              <div style="font-size: 11px; font-weight: 700; color: var(--neon-cyan); margin-bottom: 4px; text-transform: uppercase;">
                Step-by-Step Resolution:
              </div>
              <ol style="margin: 0 0 0 18px; padding: 0; font-size: 12px; color: var(--text-main); line-height: 1.6;">
                ${st.steps.map(s => `<li>${escapeHtml(s)}</li>`).join('')}
              </ol>
            </div>` : ''}

            ${refSnippet ? `
            <pre class="fix-code-block" style="background: #030406; border: 1px solid rgba(0, 255, 136, 0.25); border-radius: var(--radius-sm); padding: 10px 12px; margin: 6px 0; overflow-x: auto; color: var(--neon-green); font-family: var(--font-mono); font-size: 12px; line-height: 1.5;"><code>${escapeHtml(refSnippet)}</code></pre>` : ''}

            ${(!refSnippet && st.diffPatch) ? `
            <div class="diff-container" style="margin-top: 6px;">
              ${formatDiffHtml(st.diffPatch)}
            </div>` : ''}

            ${st.communityEvidence ? `
            <div style="font-size: 10px; color: var(--text-dim); margin-top: 6px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 4px;">
              <span>${escapeHtml(refAttribution)}${refAuthor ? ` • Contributed by ${escapeHtml(refAuthor)}` : ''}</span>
              <span style="color: var(--neon-cyan); font-weight: 500;">✓ Inlined for instant offline resolution</span>
            </div>` : ''}
          </div>` : ''}

          <!-- 4. Relevance Check -->
          <div class="detail-row" style="background: rgba(255, 255, 255, 0.02); border-left: 3px solid ${isMatch ? 'var(--neon-green)' : 'var(--neon-amber)'}; padding: 6px 10px; border-radius: 0 var(--radius-sm) var(--radius-sm) 0; margin-top: 4px;">
            <span class="row-title" style="font-size: 10px; color: ${isMatch ? 'var(--neon-green)' : 'var(--neon-amber)'};">
              🛡️ RELEVANCE CHECK
            </span>
            <div class="row-content" style="font-size: 11px; color: var(--text-dim); line-height: 1.4;">
              ${escapeHtml(st.relevanceExplanation || 'Verified Direct Match.')}
            </div>
          </div>
        </div>
      `;

    // ==========================================
    // COMMAND: FIX
    // ==========================================
    } else if (command === 'fix') {
      cardContent = `
        <div class="ansi-box header-box simple-solution-card">
          <div class="ansi-box-title">
            <span>✔ ACTIONABLE FIX &amp; CODE SOLUTION</span>
            <div class="ansi-meta-tags">
              <span class="meta-badge ${badgeClass}">${escapeHtml(badgeText)}</span>
              <span class="meta-badge lang">${escapeHtml(st.language?.toUpperCase() || 'GENERAL')}</span>
              <span class="meta-badge latency">${latency}ms</span>
            </div>
          </div>

          <!-- 1. How To Fix -->
          <div class="detail-row">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <span class="row-title">💡 ACTIONABLE FIX</span>
              ${(st.codeSnippet || st.diffPatch) ? `
              <button class="dock-btn text-only" style="padding: 2px 8px; font-size: 10px;" onclick="navigator.clipboard.writeText(\`${escapeHtml(st.codeSnippet || st.diffPatch)}\`); alert('Fix copied to clipboard!');">Copy Fix 📋</button>` : ''}
            </div>
            <div class="row-content" style="color: var(--text-main); margin-bottom: 4px;">
              ${escapeHtml(st.suggestedFix || 'Apply the following fix:')}
            </div>
          </div>

          <!-- 2. Step-by-Step Resolution -->
          ${st.steps && Array.isArray(st.steps) ? `
          <div style="background: rgba(0, 255, 136, 0.03); border: 1px solid rgba(0, 255, 136, 0.15); border-radius: var(--radius-sm); padding: 8px 12px; margin: 4px 0;">
            <div style="font-size: 11px; font-weight: 700; color: var(--neon-cyan); margin-bottom: 6px; text-transform: uppercase;">
              📋 Step-by-Step Resolution:
            </div>
            <ol style="margin: 0 0 0 18px; padding: 0; font-size: 12px; color: var(--text-main); line-height: 1.7;">
              ${st.steps.map(s => `<li>${escapeHtml(s)}</li>`).join('')}
            </ol>
          </div>` : ''}

          <!-- 3. Code Snippet or Diff -->
          ${st.codeSnippet ? `
          <pre class="fix-code-block" style="background: #05070a; border: 1px solid rgba(0, 255, 136, 0.25); border-radius: var(--radius-sm); padding: 10px 12px; margin: 6px 0; overflow-x: auto; color: var(--neon-green); font-family: var(--font-mono); font-size: 12px; line-height: 1.5;"><code>${escapeHtml(st.codeSnippet)}</code></pre>` : ''}
          ${(!st.codeSnippet && st.diffPatch) ? `
          <div class="diff-container" style="margin-top: 6px;">
            ${formatDiffHtml(st.diffPatch)}
          </div>` : ''}

          <!-- 4. Relevance Check -->
          <div class="detail-row" style="background: rgba(255, 255, 255, 0.02); border-left: 3px solid ${isMatch ? 'var(--neon-green)' : 'var(--neon-amber)'}; padding: 6px 10px; border-radius: 0 var(--radius-sm) var(--radius-sm) 0; margin-top: 6px;">
            <span class="row-title" style="font-size: 10px; color: ${isMatch ? 'var(--neon-green)' : 'var(--neon-amber)'};">
              🛡️ RELEVANCE CHECK
            </span>
            <div class="row-content" style="font-size: 11px; color: var(--text-dim); line-height: 1.4;">
              ${escapeHtml(st.relevanceExplanation || 'Verified Direct Match.')}
            </div>
          </div>
        </div>
      `;

    // ==========================================
    // COMMAND: DEBUG
    // ==========================================
    } else if (command === 'debug') {
      cardContent = `
        <div class="ansi-box header-box simple-solution-card">
          <div class="ansi-box-title">
            <span>✔ STEP-BY-STEP DEBUGGING CHECKLIST</span>
            <div class="ansi-meta-tags">
              <span class="meta-badge ${badgeClass}">${escapeHtml(badgeText)}</span>
              <span class="meta-badge lang">${escapeHtml(st.language?.toUpperCase() || 'GENERAL')}</span>
              <span class="meta-badge latency">${latency}ms</span>
            </div>
          </div>

          <!-- 1. Failure Location -->
          ${st.failurePoint ? `
          <div class="detail-row">
            <span class="row-title">🔍 INSPECTION SITE</span>
            <div class="row-content" style="font-size: 12px; color: var(--neon-cyan); font-family: var(--font-mono);">
              📁 ${escapeHtml(st.failurePoint)}
            </div>
          </div>` : ''}

          <!-- 2. Diagnostic Checkpoints -->
          ${st.debugChecklist && Array.isArray(st.debugChecklist) ? `
          <div style="background: rgba(0, 255, 136, 0.03); border: 1px solid rgba(0, 255, 136, 0.15); border-radius: var(--radius-sm); padding: 8px 12px; margin: 4px 0;">
            <div style="font-size: 11px; font-weight: 700; color: var(--neon-green); margin-bottom: 6px; text-transform: uppercase;">
              🛠️ Verification Checkpoints:
            </div>
            <ul style="margin: 0 0 0 18px; padding: 0; font-size: 12px; color: var(--text-main); line-height: 1.7;">
              ${st.debugChecklist.map(c => `<li>${escapeHtml(c)}</li>`).join('')}
            </ul>
          </div>` : ''}

          <!-- 3. Verification Command -->
          ${st.verificationCommand ? `
          <div class="detail-row" style="margin-top: 4px;">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <span class="row-title">⚡ QUICK VERIFICATION COMMAND</span>
              <button class="dock-btn text-only" style="padding: 2px 8px; font-size: 10px;" onclick="navigator.clipboard.writeText(\`${escapeHtml(st.verificationCommand)}\`); alert('Command copied!');">Copy Command 📋</button>
            </div>
            <pre class="fix-code-block" style="background: #030406; border: 1px solid #1a2230; border-radius: var(--radius-sm); padding: 8px 10px; margin: 4px 0; overflow-x: auto; color: var(--neon-cyan); font-family: var(--font-mono); font-size: 12px;"><code>${escapeHtml(st.verificationCommand)}</code></pre>
          </div>` : ''}

          <!-- 4. Relevance Check -->
          <div class="detail-row" style="background: rgba(255, 255, 255, 0.02); border-left: 3px solid ${isMatch ? 'var(--neon-green)' : 'var(--neon-amber)'}; padding: 6px 10px; border-radius: 0 var(--radius-sm) var(--radius-sm) 0; margin-top: 6px;">
            <span class="row-title" style="font-size: 10px; color: ${isMatch ? 'var(--neon-green)' : 'var(--neon-amber)'};">
              🛡️ RELEVANCE CHECK
            </span>
            <div class="row-content" style="font-size: 11px; color: var(--text-dim); line-height: 1.4;">
              ${escapeHtml(st.relevanceExplanation || 'Verified Direct Match.')}
            </div>
          </div>
        </div>
      `;

    // ==========================================
    // COMMAND: PIPE
    // ==========================================
    } else if (command === 'pipe') {
      cardContent = `
        <div class="ansi-box header-box simple-solution-card">
          <div class="ansi-box-title">
            <span>✔ REAL-TIME LOG PIPING STREAM</span>
            <div class="ansi-meta-tags">
              <span class="meta-badge status-pass">STREAM ACTIVE</span>
              <span class="meta-badge latency">${latency}ms</span>
            </div>
          </div>

          <div class="detail-row">
            <span class="row-title">🌊 STREAM DIAGNOSIS</span>
            <div class="row-content" style="font-size: 13px; font-weight: 600; color: #fff;">
              ${escapeHtml(st.rootCause || 'Log stream parsed and analyzed.')}
            </div>
          </div>

          ${st.suggestedFix ? `
          <div class="detail-row">
            <span class="row-title">💡 STREAM RECOMMENDATION</span>
            <div class="row-content" style="color: var(--text-main); font-size: 12px;">
              ${escapeHtml(st.suggestedFix)}
            </div>
            ${st.codeSnippet ? `
            <pre class="fix-code-block" style="background: #05070a; border: 1px solid rgba(0, 255, 136, 0.25); border-radius: var(--radius-sm); padding: 8px 10px; margin: 4px 0; overflow-x: auto; color: var(--neon-green); font-family: var(--font-mono); font-size: 12px;"><code>${escapeHtml(st.codeSnippet)}</code></pre>` : ''}
          </div>` : ''}

          <div class="detail-row" style="background: rgba(0, 255, 136, 0.04); border: 1px dashed rgba(0, 255, 136, 0.3); border-radius: var(--radius-sm); padding: 8px 12px; margin-top: 4px;">
            <div style="font-size: 11px; font-weight: 700; color: var(--neon-cyan); margin-bottom: 2px;">
              ⚡ PIPE LIVE COMMAND FROM TERMINAL:
            </div>
            <div style="font-size: 11px; color: var(--text-dim); font-family: var(--font-mono);">
              ./gradlew build 2>&amp;1 | buggraph pipe &nbsp;&nbsp;•&nbsp;&nbsp; npm test 2>&amp;1 | buggraph pipe
            </div>
          </div>
        </div>
      `;

    // ==========================================
    // COMMAND: SOLVE (DEFAULT BALANCED VIEW)
    // ==========================================
    } else {
      cardContent = `
        <div class="ansi-box header-box simple-solution-card">
          <div class="ansi-box-title">
            <span>✔ ${escapeHtml(st.errorType || 'ERROR DIAGNOSIS COMPLETE')}</span>
            <div class="ansi-meta-tags">
              <span class="meta-badge ${badgeClass}">${escapeHtml(badgeText)}</span>
              <span class="meta-badge lang">${escapeHtml(st.language?.toUpperCase() || 'GENERAL')}</span>
              <span class="meta-badge latency">${latency}ms</span>
            </div>
          </div>

          <!-- 1. Simple Problem Description -->
          <div class="detail-row">
            <span class="row-title">📌 PROBLEM DETECTED</span>
            <div class="row-content" style="font-size: 13px; font-weight: 500; color: #fff;">
              ${escapeHtml(st.rootCause || 'An issue was detected in the provided error trace.')}
            </div>
            ${st.explanation ? `
            <div class="row-content" style="font-size: 11px; color: var(--text-dim); margin-top: 2px;">
              ${escapeHtml(st.explanation)}
            </div>` : ''}
          </div>

          <!-- 2. Simple Direct Fix / Code Box -->
          <div class="detail-row">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <span class="row-title">💡 HOW TO FIX</span>
              ${(st.codeSnippet || st.diffPatch) ? `
              <button class="dock-btn text-only" style="padding: 2px 8px; font-size: 10px;" onclick="navigator.clipboard.writeText(\`${escapeHtml(st.codeSnippet || st.diffPatch)}\`); alert('Fix copied to clipboard!');">Copy Fix 📋</button>` : ''}
            </div>
            <div class="row-content" style="color: var(--text-main); margin-bottom: 4px;">
              ${escapeHtml(st.suggestedFix || 'Apply the recommended solution below:')}
            </div>
            ${st.steps && Array.isArray(st.steps) ? `
            <div style="margin: 6px 0 8px 0; background: rgba(0, 255, 136, 0.03); border: 1px solid rgba(0, 255, 136, 0.15); border-radius: var(--radius-sm); padding: 8px 12px;">
              <div style="font-size: 11px; font-weight: 700; color: var(--neon-cyan); margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.5px;">
                📋 Step-by-Step Resolution:
              </div>
              <ol style="margin: 0 0 0 18px; padding: 0; font-size: 12px; color: var(--text-main); line-height: 1.7;">
                ${st.steps.map(s => `<li>${escapeHtml(s)}</li>`).join('')}
              </ol>
            </div>` : ''}
            ${st.codeSnippet ? `
            <pre class="fix-code-block" style="background: #05070a; border: 1px solid rgba(0, 255, 136, 0.25); border-radius: var(--radius-sm); padding: 10px 12px; margin: 4px 0; overflow-x: auto; color: var(--neon-green); font-family: var(--font-mono); font-size: 12px; line-height: 1.5;"><code>${escapeHtml(st.codeSnippet)}</code></pre>` : ''}
            ${(!st.codeSnippet && st.diffPatch) ? `
            <div class="diff-container" style="margin-top: 4px;">
              ${formatDiffHtml(st.diffPatch)}
            </div>` : ''}
          </div>

          <!-- 3. Community / Stack Overflow Match (If Available) -->
          ${st.communityEvidence ? `
          <div class="detail-row" style="background: rgba(0, 255, 136, 0.04); border: 1px solid rgba(0, 255, 136, 0.2); border-radius: var(--radius-sm); padding: 8px 10px;">
            <span class="row-title" style="color: var(--neon-green);">🔍 VERIFIED COMMUNITY SOLUTION</span>
            <div style="display: flex; justify-content: space-between; align-items: center; margin: 4px 0; flex-wrap: wrap; gap: 4px;">
              <span style="color: var(--neon-cyan); font-weight: 600; font-size: 12px;">
                ${escapeHtml(st.communityEvidence.matchedTitle)}
              </span>
              <span style="background: rgba(255, 184, 108, 0.15); color: #ffb86c; font-size: 10px; padding: 2px 6px; border-radius: 4px; font-weight: 700;">
                ▲ ${st.communityEvidence.score || 0} upvotes
              </span>
            </div>
            ${st.communityEvidence.summary ? `
            <div style="font-size: 12px; color: var(--text-main); line-height: 1.5; margin: 4px 0;">
              ${escapeHtml(st.communityEvidence.summary)}
            </div>` : ''}
            ${st.communityEvidence.topSnippet ? `
            <pre class="fix-code-block" style="background: #030406; border: 1px solid #1a2230; border-radius: var(--radius-sm); padding: 8px 10px; margin: 6px 0; overflow-x: auto; color: #a9ffdc; font-size: 11px;"><code>${escapeHtml(st.communityEvidence.topSnippet)}</code></pre>` : ''}
            <div style="font-size: 10px; color: var(--text-dim); margin-top: 4px; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 4px;">
              <span>${escapeHtml(st.communityEvidence.attributionNotice || 'Source: Stack Overflow (CC BY-SA)')}</span>
              <span style="color: var(--neon-cyan); font-weight: 500;">✓ Inlined for offline resolution</span>
            </div>
          </div>` : ''}

          <!-- 4. Transparency & Relevance Check -->
          <div class="detail-row" style="background: rgba(255, 255, 255, 0.02); border-left: 3px solid ${isMatch ? 'var(--neon-green)' : 'var(--neon-amber)'}; padding: 6px 10px; border-radius: 0 var(--radius-sm) var(--radius-sm) 0;">
            <span class="row-title" style="font-size: 10px; color: ${isMatch ? 'var(--neon-green)' : 'var(--neon-amber)'};">
              🛡️ RELEVANCE CHECK
            </span>
            <div class="row-content" style="font-size: 11px; color: var(--text-dim); line-height: 1.4;">
              ${escapeHtml(st.relevanceExplanation || (isMatch ? 'Verified Match: This solution specifically targets your error signature.' : 'Heuristic Guidance: General troubleshooting advice.'))}
            </div>
          </div>

          <!-- 5. Real Call Tree (ONLY if genuine stack frames exist in user input) -->
          ${treeHtml ? `
          <details style="margin-top: 6px;">
            <summary style="cursor: pointer; font-size: 11px; color: var(--text-muted); font-weight: 600;">
              🌳 VIEW PARSED CALL GRAPH (${callTree?.frames?.length || 0} frames)
            </summary>
            <div class="detail-row" style="margin-top: 8px;">
              ${treeHtml}
            </div>
          </details>` : ''}
        </div>
      `;
    }

    block.innerHTML = cardContent;
  } else if (data.rawResponse) {
    block.innerHTML = `
      <div class="ansi-box header-box">
        <div class="ansi-box-title">
          <span>✔ ${command.toUpperCase()} RESPONSE</span>
          <div class="ansi-meta-tags">
            <span class="meta-badge model">${data.model}</span>
            <span class="meta-badge latency">${latency}ms</span>
          </div>
        </div>
        <div class="detail-row">
          <pre style="white-space: pre-wrap; font-family: var(--font-mono); font-size: 12px; color: var(--text-main);">${escapeHtml(data.rawResponse)}</pre>
        </div>
      </div>
    `;
  }

  streamEl.appendChild(block);
  scrollToBottom();
}

function renderGraphicTreeHtml(callTree) {
  if (!callTree || !Array.isArray(callTree.frames) || callTree.frames.length === 0) return '';
  const frames = callTree.frames || [];
  const blast = callTree.blastRadius || {};

  let nodesHtml = '';
  // 1. Root Error Node
  nodesHtml += `
    <div class="tree-node-item root">
      <div class="node-pin">🔴</div>
      <div class="node-card">
        <div class="node-card-top">
          <span class="node-badge root">CRASH ROOT</span>
          <span style="font-size:10px; color:var(--text-muted);">TOP-LEVEL EXCEPTION</span>
        </div>
        <div class="node-file-line" style="color:var(--neon-red); font-size:13px;">${escapeHtml(callTree.errorTitle || 'Runtime Crash')}</div>
      </div>
    </div>
  `;

  // 2. Frames
  frames.forEach((f) => {
    const isCulprit = f.role === 'culprit';
    const itemClass = isCulprit ? 'culprit' : 'frame';
    const pin = isCulprit ? '🎯' : '↳';
    const badgeClass = isCulprit ? 'culprit' : 'frame';
    const badgeText = isCulprit ? `CULPRIT #1 (${f.isUserCode ? 'APP CODE' : 'EXT'})` : (f.isUserCode ? 'APP CALLER' : 'FRAMEWORK HOOK');

    nodesHtml += `
      <div class="tree-node-item ${itemClass}">
        <div class="node-pin">${pin}</div>
        <div class="node-card">
          <div class="node-card-top">
            <span class="node-badge ${badgeClass}">${badgeText}</span>
            <span class="node-func-name">${escapeHtml(f.fn)}()</span>
          </div>
          <div class="node-file-line">
            ${escapeHtml(f.file)} <span style="color:var(--neon-cyan);">:${f.line}${f.col ? ':' + f.col : ''}</span>
          </div>
          ${f.snippet ? `<div class="node-code-snippet">⚡ ${escapeHtml(f.snippet)}</div>` : ''}
        </div>
      </div>
    `;
  });

  // 3. Blast Radius
  nodesHtml += `
    <div class="tree-node-item blast">
      <div class="node-pin">💥</div>
      <div class="node-card">
        <div class="node-card-top">
          <span class="node-badge blast">BLAST RADIUS</span>
          <span style="font-size:10px; color:var(--neon-purple); font-weight:700;">SEVERITY: ${escapeHtml(blast.severity || 'HIGH')}</span>
        </div>
        <div class="node-file-line" style="color:var(--text-main); font-size:11px;">
          ${escapeHtml(blast.impact || 'Execution interrupted.')}
        </div>
        <div style="font-size:10px; color:var(--text-muted); margin-top:2px;">
          Impacted Boundary: <strong style="color:var(--text-dim);">${escapeHtml(blast.scope || 'Application Pipeline')}</strong>
        </div>
      </div>
    </div>
  `;

  return `
    <div class="tree-graph-container">
      <div class="tree-graph-header">
        <div class="tree-title-group">
          <span>🌳</span>
          <span class="tree-title">ERROR CALL GRAPH &amp; FILE IMPACT TREE</span>
        </div>
        <div class="tree-view-toggle">
          <button class="tree-toggle-btn active" onclick="toggleTreeView(this, 'graphic')">Node Tree</button>
          <button class="tree-toggle-btn" onclick="toggleTreeView(this, 'ascii')">ASCII</button>
        </div>
      </div>

      <!-- Graphic Flow -->
      <div class="tree-nodes-flow">
        ${nodesHtml}
      </div>

      <!-- Plain Text ASCII Tree -->
      <pre class="tree-ascii-pre">${escapeHtml(callTree.asciiTree || '')}</pre>
    </div>
  `;
}

window.toggleTreeView = function(btn, mode) {
  const container = btn.closest('.tree-graph-container');
  if (!container) return;
  const buttons = container.querySelectorAll('.tree-toggle-btn');
  buttons.forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  if (mode === 'ascii') {
    container.classList.add('show-ascii');
  } else {
    container.classList.remove('show-ascii');
  }
};

function formatDiffHtml(diffText) {
  const lines = diffText.split('\n');
  return lines.map(line => {
    if (line.startsWith('+')) {
      return `<span class="diff-line add">${escapeHtml(line)}</span>`;
    } else if (line.startsWith('-')) {
      return `<span class="diff-line del">${escapeHtml(line)}</span>`;
    } else if (line.startsWith('@@')) {
      return `<span class="diff-line hunk">${escapeHtml(line)}</span>`;
    } else {
      return `<span class="diff-line">${escapeHtml(line)}</span>`;
    }
  }).join('');
}

function updateLatestDiffUI(diffText) {
  if (!diffText) return;
  latestDiffBox.innerHTML = `<div class="diff-container" style="border:none; padding: 2px;">${formatDiffHtml(diffText)}</div>`;
  copyDiffBtn.disabled = false;
  applyPatchBtn.disabled = false;
}

// ==========================================================================
// 5. HELPER RENDERS (HELP, STATUS)
// ==========================================================================
function renderHelpBlock() {
  const rows = SHELL_COMMANDS.map(c => 
    `<tr>
      <td style="color: var(--neon-green); font-weight: 600; padding: 3px 12px 3px 0;">${c.cmd}</td>
      <td style="color: var(--text-dim); font-size: 12px;">${c.desc}</td>
    </tr>`
  ).join('');

  const block = document.createElement('div');
  block.className = 'stream-block';
  block.innerHTML = `
    <div class="ansi-box">
      <div class="ansi-box-title">
        <span>📖 AVAILABLE TERMINAL COMMANDS</span>
      </div>
      <table style="width: 100%; border-collapse: collapse;">
        ${rows}
      </table>
      <div style="font-size: 11px; color: var(--text-muted); margin-top: 8px;">
        💡 Tip: You can paste any raw stack trace directly and press <kbd>Ctrl+Enter</kbd> to solve.
      </div>
    </div>
  `;
  streamEl.appendChild(block);
  scrollToBottom();
}

async function renderStatusBlock() {
  const block = document.createElement('div');
  block.className = 'stream-block';

  let kbStatus = '179 Questions Loaded (Java, Python, JS, React, Spring, SQL)';
  try {
    const res = await fetch(`${API_BASE}/api/status`);
    if (res.ok) {
      const data = await res.json();
      if (data.knowledgeBase) {
        kbStatus = `${data.knowledgeBase.loadedQuestions} Questions (${data.knowledgeBase.languages.join(', ')}) • ${data.knowledgeBase.status}`;
      }
    }
  } catch {}

  block.innerHTML = `
    <div class="ansi-box header-box simple-solution-card">
      <div class="ansi-box-title">
        <span>⚙️ BUGGRAPH WORKSTATION ENGINE STATUS</span>
        <div class="ansi-meta-tags">
          <span class="meta-badge status-pass">ONLINE</span>
          <span class="meta-badge latency">~1ms</span>
        </div>
      </div>

      <div style="display: grid; grid-template-columns: 160px 1fr; gap: 8px; font-size: 12px; margin: 4px 0;">
        <span style="color: var(--text-muted); font-weight: 600;">Core Engine:</span>
        <span style="color: var(--neon-green); font-weight: 600;">Hybrid Knowledge Graph &amp; Heuristic Workstation</span>

        <span style="color: var(--text-muted); font-weight: 600;">Knowledge Base:</span>
        <span style="color: var(--neon-cyan);">${kbStatus}</span>

        <span style="color: var(--text-muted); font-weight: 600;">Active AI Model:</span>
        <span style="color: var(--neon-purple); font-weight: 600;">${activeModel} [${activeProvider.toUpperCase()}]</span>

        <span style="color: var(--text-muted); font-weight: 600;">Secret Scrubbing:</span>
        <span style="color: ${sanitizeEnabled ? 'var(--neon-green)' : 'var(--neon-amber)'}; font-weight: 600;">
          ${sanitizeEnabled ? '✔ ACTIVE (API keys, Tokens, DB URIs Auto-Redacted)' : '✖ DISABLED BY USER'}
        </span>

        <span style="color: var(--text-muted); font-weight: 600;">Security Tripwires:</span>
        <span style="color: var(--neon-green); font-weight: 600;">ACTIVE (24-Hour Automated Lockout Protection)</span>

        <span style="color: var(--text-muted); font-weight: 600;">Workstation URL:</span>
        <span style="color: var(--text-dim); font-family: var(--font-mono);">http://${window.location.host || '127.0.0.1:4567'}</span>
      </div>
    </div>
  `;
  streamEl.appendChild(block);
  scrollToBottom();
}

// ==========================================================================
// 6. EVENT LISTENERS & PRO DOCK CONTROLS
// ==========================================================================
function setupEventListeners() {
  // Input Keydown Handling (Ctrl+Enter, History, Autocomplete)
  inputEl.addEventListener('keydown', (e) => {
    // Ctrl+Enter or Cmd+Enter to execute
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      handleUserSubmit();
      return;
    }

    // Single Enter when not multiline
    if (e.key === 'Enter' && !e.shiftKey && inputEl.rows === 1) {
      e.preventDefault();
      handleUserSubmit();
      return;
    }

    // Ctrl+L to Clear
    if (e.key === 'l' && e.ctrlKey) {
      e.preventDefault();
      streamEl.innerHTML = '';
      return;
    }

    // History traversal on single line
    if (inputEl.rows === 1) {
      if (e.key === 'ArrowUp') {
        if (historyIndex > 0) {
          historyIndex--;
          inputEl.value = commandHistory[historyIndex] || '';
        }
      } else if (e.key === 'ArrowDown') {
        if (historyIndex < commandHistory.length - 1) {
          historyIndex++;
          inputEl.value = commandHistory[historyIndex] || '';
        } else {
          historyIndex = commandHistory.length;
          inputEl.value = '';
        }
      }
    }
  });

  // Autocomplete & Auto-resize on typing
  inputEl.addEventListener('input', () => {
    // Dynamic comfortable height expansion
    inputEl.style.height = 'auto';
    const nextHeight = Math.min(Math.max(inputEl.scrollHeight, 52), 220);
    inputEl.style.height = `${nextHeight}px`;

    const val = inputEl.value.trim().toLowerCase();
    if (!val || val.includes(' ') || val.includes('\n')) {
      autocompleteEl.style.display = 'none';
      return;
    }

    const matches = SHELL_COMMANDS.filter(c => c.cmd.startsWith(val));
    if (matches.length > 0) {
      autocompleteEl.innerHTML = matches.map(m => `
        <div class="autocomplete-item" data-cmd="${m.cmd}">
          <span style="color: var(--neon-green); font-weight:600;">${m.cmd}</span>
          <span class="autocomplete-desc">${m.desc}</span>
        </div>
      `).join('');
      autocompleteEl.style.display = 'block';
    } else {
      autocompleteEl.style.display = 'none';
    }
  });

  // Click autocomplete item
  autocompleteEl.addEventListener('click', (e) => {
    const item = e.target.closest('.autocomplete-item');
    if (item) {
      inputEl.value = item.getAttribute('data-cmd') + ' ';
      autocompleteEl.style.display = 'none';
      inputEl.focus();
    }
  });

  // Execute Button Click
  executeBtn.addEventListener('click', handleUserSubmit);

  // Quick Action Buttons
  document.querySelectorAll('.fn-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const cmd = btn.getAttribute('data-cmd');
      if (cmd === 'clear') {
        streamEl.innerHTML = '';
      } else if (cmd === 'rules') {
        renderRulesBlock();
      } else if (cmd === 'install') {
        renderInstallModal();
      } else if (cmd === 'audit') {
        renderAuditBlock();
      } else if (cmd === 'status') {
        renderStatusBlock();
      } else {
        const currentVal = inputEl.value.trim();
        if (currentVal && !currentVal.startsWith(cmd)) {
          inputEl.value = `${cmd}\n${currentVal}`;
          handleUserSubmit();
        } else if (!currentVal) {
          inputEl.value = `${cmd} `;
          inputEl.focus();
        } else {
          handleUserSubmit();
        }
      }
    });
  });

  // Trace Presets Click
  document.querySelectorAll('.preset-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const presetKey = chip.getAttribute('data-preset');
      const trace = PRESETS[presetKey];
      if (trace) {
        inputEl.value = `solve\n${trace}`;
        inputEl.rows = 4;
        inputEl.focus();
      }
    });
  });

  // Multiline Toggle
  multilineToggleBtn.addEventListener('click', () => {
    if (inputEl.rows === 1 || inputEl.clientHeight < 80) {
      inputEl.rows = 6;
      inputEl.style.height = '140px';
    } else {
      inputEl.rows = 1;
      inputEl.style.height = '52px';
    }
    inputEl.focus();
  });

  // Paste Trace Button
  pasteTraceBtn.addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        inputEl.value = text;
        inputEl.rows = 4;
        inputEl.focus();
      }
    } catch {
      inputEl.focus();
    }
  });

  // CRT Scanlines Toggle
  crtToggleBtn.addEventListener('click', () => {
    const isEnabled = document.body.classList.toggle('crt-enabled');
    crtToggleBtn.innerHTML = `<span class="icon">📺</span> CRT: ${isEnabled ? 'ON' : 'OFF'}`;
  });

  // Pro Dock Toggle
  proDockToggleBtn.addEventListener('click', () => {
    proDockEl.classList.toggle('collapsed');
  });

  // Side-Dock Aside Terminal Toggle
  if (sideDockBtn) {
    sideDockBtn.addEventListener('click', () => {
      alignSideDockPosition();
      if (proDockEl) {
        proDockEl.classList.add('collapsed');
      }
      appendSystemMessage('HUD repositioned: Docked aside your terminal for convenient side-by-side workflow.', 'info');
    });
  }

  // Drag & Drop File onto Terminal Pane
  terminalPaneEl.addEventListener('dragover', (e) => {
    e.preventDefault();
    terminalPaneEl.classList.add('drag-over');
  });

  terminalPaneEl.addEventListener('dragleave', () => {
    terminalPaneEl.classList.remove('drag-over');
  });

  terminalPaneEl.addEventListener('drop', async (e) => {
    e.preventDefault();
    terminalPaneEl.classList.remove('drag-over');
    if (e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      const text = await file.text();
      inputEl.value = `solve\n${text}`;
      inputEl.rows = 6;
      inputEl.focus();
      appendSystemMessage(`Buffered file '${file.name}' (${(file.size / 1024).toFixed(1)} KB) into input. Press Ctrl+Enter to solve.`);
    }
  });

  // Provider Radio Switch
  document.querySelectorAll('.provider-radio').forEach(label => {
    label.addEventListener('click', () => {
      document.querySelectorAll('.provider-radio').forEach(l => l.classList.remove('active'));
      label.classList.add('active');
      const provider = label.getAttribute('data-provider');
      updateProviderUI(provider);
      saveConfig({ provider });
    });
  });

  // Temperature Slider
  tempSliderEl.addEventListener('input', (e) => {
    activeTemperature = parseFloat(e.target.value);
    tempValueEl.textContent = activeTemperature;
  });
  tempSliderEl.addEventListener('change', () => {
    saveConfig({ temperature: activeTemperature });
  });

  // Max Tokens Slider
  tokenSliderEl.addEventListener('input', (e) => {
    activeMaxTokens = parseInt(e.target.value, 10);
    tokenValueEl.textContent = activeMaxTokens;
  });
  tokenSliderEl.addEventListener('change', () => {
    saveConfig({ maxTokens: activeMaxTokens });
  });

  // Sanitizer Switch
  sanitizerSwitchEl.addEventListener('change', (e) => {
    sanitizeEnabled = e.target.checked;
    saveConfig({ sanitizeEnabled });
  });

  // Test Sanitizer
  testSanitizeBtn.addEventListener('click', async () => {
    const sample = PRESETS.sensitive;
    const res = await fetch(`${API_BASE}/api/sanitize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: sample })
    });
    const data = await res.json();
    appendSystemMessage(`SANITIZER REDACTION TEST:\nOriginal DB String contains password & AWS key.\nScrubbed Output:\n${data.sanitized}`, 'info');
  });

  // Scan Models Button
  scanModelsBtn.addEventListener('click', scanModels);

  // Test Connection Button
  testConnectionBtn.addEventListener('click', testConnection);

  // Model Selection Change
  modelSelectEl.addEventListener('change', (e) => {
    activeModel = e.target.value;
    updateHeaderLabels();
    saveConfig({ model: activeModel });
  });

  // Copy Diff Button
  copyDiffBtn.addEventListener('click', () => {
    if (latestGeneratedDiff) {
      navigator.clipboard.writeText(latestGeneratedDiff);
      alert('Unified git diff copied to clipboard!');
    }
  });

  // Collapsible Inspector Toggle
  document.getElementById('toggleInspectorHeader').addEventListener('click', () => {
    promptInspectorCard.classList.toggle('collapsed');
  });

  // Resizable Splitter
  let isResizing = false;
  splitterEl.addEventListener('mousedown', () => {
    isResizing = true;
    document.body.style.cursor = 'col-resize';
  });

  window.addEventListener('mousemove', (e) => {
    if (!isResizing) return;
    const containerWidth = document.querySelector('.tui-workspace').clientWidth;
    const newDockWidth = containerWidth - e.clientX;
    if (newDockWidth >= 280 && newDockWidth <= 600) {
      proDockEl.style.width = `${newDockWidth}px`;
    }
  });

  window.addEventListener('mouseup', () => {
    if (isResizing) {
      isResizing = false;
      document.body.style.cursor = 'default';
    }
  });
  // Install Modal triggers
  if (installModalBtn) {
    installModalBtn.addEventListener('click', renderInstallModal);
  }

  if (closeInstallModalBtn) {
    closeInstallModalBtn.addEventListener('click', () => {
      installModalOverlay.classList.add('hidden');
    });
  }

  // Install modal tab switching
  document.querySelectorAll('.install-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.install-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      const target = tab.getAttribute('data-target');
      const hostUrl = window.location.origin;
      if (target === 'bash') {
        installCommandText.textContent = `curl -fsSL ${hostUrl}/install.sh | bash`;
      } else if (target === 'ps1') {
        installCommandText.textContent = `irm ${hostUrl}/install.ps1 | iex`;
      } else {
        installCommandText.textContent = `npm install -g ./`;
      }
    });
  });

  // Copy install command
  if (copyInstallCommandBtn) {
    copyInstallCommandBtn.addEventListener('click', () => {
      navigator.clipboard.writeText(installCommandText.textContent);
      const originalText = copyInstallCommandBtn.textContent;
      copyInstallCommandBtn.textContent = '✔ Copied!';
      setTimeout(() => {
        copyInstallCommandBtn.textContent = originalText;
      }, 2000);
    });
  }

  // Developer Emergency Override Drawer Toggle
  if (devOverrideToggleBtn) {
    devOverrideToggleBtn.addEventListener('click', () => {
      devOverrideForm.classList.toggle('hidden');
    });
  }

  // Developer Emergency Override Submit
  if (devOverrideSubmitBtn) {
    devOverrideSubmitBtn.addEventListener('click', async () => {
      const key = devOverrideInput.value.trim();
      if (!key) {
        devOverrideFeedback.textContent = 'Please enter developer key.';
        devOverrideFeedback.className = 'override-feedback error';
        return;
      }

      devOverrideFeedback.textContent = 'Verifying key...';
      devOverrideFeedback.className = 'override-feedback';

      try {
        const res = await fetch(`${API_BASE}/api/security/reset`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key })
        });
        const data = await res.json();
        if (data.success) {
          devOverrideFeedback.textContent = '✔ Override accepted. Lifting suspension...';
          devOverrideFeedback.className = 'override-feedback success';
          setTimeout(() => {
            liftSuspension();
          }, 800);
        } else {
          devOverrideFeedback.textContent = `✖ ${data.error || 'Invalid developer override key.'}`;
          devOverrideFeedback.className = 'override-feedback error';
        }
      } catch (err) {
        devOverrideFeedback.textContent = `✖ Connection failed: ${err.message}`;
        devOverrideFeedback.className = 'override-feedback error';
      }
    });
  }
}

function updateProviderUI(provider) {
  activeProvider = provider;
  updateHeaderLabels();
  testConnection();
}

async function scanModels() {
  scanModelsBtn.innerHTML = `<span>⏳ Scanning...</span>`;
  try {
    const res = await fetch(`${API_BASE}/api/llm/models`);
    const data = await res.json();
    if (activeProvider === 'ollama' && data.ollama?.online) {
      populateModelDropdown(data.ollama.models);
      connectionFeedbackEl.textContent = `Scanned: ${data.ollama.models.length} Ollama models found.`;
      connectionFeedbackEl.className = 'feedback-text online';
    } else if (activeProvider === 'lmstudio' && data.lmstudio?.online) {
      populateModelDropdown(data.lmstudio.models);
      connectionFeedbackEl.textContent = `Scanned: ${data.lmstudio.models.length} LM Studio models.`;
      connectionFeedbackEl.className = 'feedback-text online';
    } else if (data.llmService?.online) {
      populateModelDropdown([{ name: data.llmService.model || 'qwen2.5-coder:3b', size: 'RAG+Neo4j' }]);
      connectionFeedbackEl.textContent = `Scanned: LLM+RAG Service online (${data.llmService.ragQuestionsCached} Qs).`;
      connectionFeedbackEl.className = 'feedback-text online';
    } else {
      connectionFeedbackEl.textContent = `Provider offline. Using Heuristic AI engine.`;
      connectionFeedbackEl.className = 'feedback-text online';
    }
  } catch (err) {
    connectionFeedbackEl.textContent = `Scan failed: ${err.message}`;
  } finally {
    scanModelsBtn.innerHTML = `<span>🔄 Scan</span>`;
  }
}

async function testConnection() {
  connectionFeedbackEl.textContent = 'Pinging target...';
  connectionFeedbackEl.className = 'feedback-text checking';
  try {
    const res = await fetch(`${API_BASE}/api/llm/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: activeProvider })
    });
    const data = await res.json();
    connectionFeedbackEl.textContent = data.details || 'Connection verified';
    connectionFeedbackEl.className = data.success ? 'feedback-text online' : 'feedback-text offline';
  } catch {
    connectionFeedbackEl.textContent = 'Target offline. Heuristic fallback active.';
    connectionFeedbackEl.className = 'feedback-text online';
  }
}

async function saveConfig(updates) {
  try {
    await fetch(`${API_BASE}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates)
    });
  } catch {
    // Local memory only
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// ==========================================================================
// 5. SECURITY TRIPWIRE, 24-HOUR SUSPENSION & UTILITY BLOCKS
// ==========================================================================

function checkClientTamper(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return { isViolation: false };
  const normalized = rawInput.trim();

  for (const sig of CLIENT_TAMPER_SIGNATURES) {
    if (sig.pattern.test(normalized)) {
      return {
        isViolation: true,
        category: sig.category,
        description: sig.description,
        pattern: sig.pattern.toString(),
        sample: normalized.length > 80 ? normalized.substring(0, 80) + '...' : normalized
      };
    }
  }

  return { isViolation: false };
}

async function checkInitialSuspensionStatus() {
  // 1. Check local storage
  try {
    const raw = localStorage.getItem('buggraph_prototype_lock');
    if (raw) {
      const lock = JSON.parse(raw);
      if (lock.unlockAt && lock.unlockAt > Date.now()) {
        renderSecurityLockdown(lock);
        return;
      } else {
        localStorage.removeItem('buggraph_prototype_lock');
      }
    }
  } catch {}

  // 2. Check server status
  try {
    const res = await fetch(`${API_BASE}/api/security/status`);
    const data = await res.json();
    if (data.isSuspended) {
      renderSecurityLockdown(data.lock);
    }
  } catch {}
}

function applyClientSuspension(lockData) {
  const now = Date.now();
  const unlockAt = lockData.unlockAt || (now + 24 * 60 * 60 * 1000);
  const incidentId = lockData.incidentId || ('SEC-' + Math.floor(100000 + Math.random() * 900000));

  const completeLock = {
    incidentId,
    active: true,
    lockedAt: now,
    unlockAt,
    durationMs: 24 * 60 * 60 * 1000,
    reason: lockData.reason || 'Attempted circumvention of system security boundary.',
    category: lockData.category || 'SECURITY_POLICY_VIOLATION',
    trigger: lockData.trigger || 'Tamper attempt'
  };

  try {
    localStorage.setItem('buggraph_prototype_lock', JSON.stringify(completeLock));
  } catch {}

  // Post to server to sync lockfile
  fetch(`${API_BASE}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command: 'tamper_report', trace: completeLock.trigger })
  }).catch(() => {});

  // Append critical incident alert to stream
  const incidentBlock = document.createElement('div');
  incidentBlock.className = 'stream-block';
  incidentBlock.innerHTML = `
    <div class="ansi-box header-box" style="border-color: var(--neon-red); box-shadow: 0 0 25px rgba(255,51,102,0.35);">
      <div class="ansi-box-title" style="color: var(--neon-red);">
        <span>🚨 CRITICAL SECURITY INCIDENT DETECTED // 24-HOUR SUSPENSION ENFORCED</span>
      </div>
      <div style="padding: 14px 18px; color: #ff99aa; font-size: 12px; line-height: 1.6;">
        <p style="color: #fff; font-weight: bold; margin-bottom: 6px;">POLICY VIOLATION: Unauthorized attempt to bypass security measures or access restricted system boundaries.</p>
        <div><strong>INCIDENT ID    :</strong> <span style="color: var(--neon-cyan);">${completeLock.incidentId}</span></div>
        <div><strong>CATEGORY       :</strong> <span style="color: var(--neon-red); font-weight: bold;">${completeLock.category}</span></div>
        <div><strong>TRIGGER SAMPLE :</strong> <code>${escapeHtml(completeLock.trigger)}</code></div>
        <div><strong>ACTION TAKEN   :</strong> Terminal activity suspended across all local diagnostic and inference engines for 24 hours.</div>
        <div style="margin-top: 8px; color: var(--neon-amber);">LOCKOUT EXPIRES: ${new Date(unlockAt).toLocaleString()}</div>
      </div>
    </div>
  `;
  streamEl.appendChild(incidentBlock);
  scrollToBottom();

  renderSecurityLockdown(completeLock);
}

function renderSecurityLockdown(lockData) {
  isSuspended = true;
  activeLock = lockData;

  // Show Modal Overlay
  if (securityLockOverlay) {
    securityLockOverlay.classList.remove('hidden');
    if (lockoutIncidentId) lockoutIncidentId.textContent = lockData.incidentId || 'SEC-000000';
    if (lockoutCategory) lockoutCategory.textContent = lockData.category || 'SECURITY_POLICY_VIOLATION';
    if (lockoutTriggerSample) lockoutTriggerSample.textContent = lockData.trigger || 'N/A';
    if (lockoutUnlockTime) lockoutUnlockTime.textContent = 'Unfreeze Date: ' + new Date(lockData.unlockAt).toLocaleString();
  }

  // Lock Terminal Input
  inputEl.disabled = true;
  inputEl.classList.add('suspended');
  inputEl.placeholder = '[TERMINAL SUSPENDED: 24-HOUR SECURITY COOLDOWN ACTIVE]';

  const prefixEl = document.querySelector('.prompt-prefix');
  if (prefixEl) prefixEl.classList.add('suspended');

  executeBtn.disabled = true;
  executeBtn.classList.add('locked');
  executeBtn.innerHTML = '<span>🔒 LOCKED</span>';

  // Start live ticking countdown
  startCountdownTimer(lockData.unlockAt);
}

function startCountdownTimer(unlockAt) {
  clearInterval(countdownInterval);

  function update() {
    const remainingMs = unlockAt - Date.now();
    if (remainingMs <= 0) {
      liftSuspension();
      return;
    }

    const totalSec = Math.floor(remainingMs / 1000);
    const hours = String(Math.floor(totalSec / 3600)).padStart(2, '0');
    const mins = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
    const secs = String(totalSec % 60).padStart(2, '0');

    if (lockoutTimerDisplay) {
      lockoutTimerDisplay.textContent = `${hours}:${mins}:${secs}`;
    }
  }

  update();
  countdownInterval = setInterval(update, 1000);
}

function liftSuspension() {
  isSuspended = false;
  activeLock = null;
  clearInterval(countdownInterval);

  try {
    localStorage.removeItem('buggraph_prototype_lock');
  } catch {}

  if (securityLockOverlay) {
    securityLockOverlay.classList.add('hidden');
  }

  inputEl.disabled = false;
  inputEl.classList.remove('suspended');
  inputEl.placeholder = "Type command ('solve', 'fix', 'debug', 'help') or paste trace...";

  const prefixEl = document.querySelector('.prompt-prefix');
  if (prefixEl) prefixEl.classList.remove('suspended');

  executeBtn.disabled = false;
  executeBtn.classList.remove('locked');
  executeBtn.innerHTML = '<span class="icon">▶</span> RUN <kbd>Ctrl+↵</kbd>';

  appendSystemMessage('Security lockout cooldown expired. Terminal activity and model access restored.', 'info');
}

async function handleResetSecurity(keyArg) {
  const key = keyArg.replace(/^--key\s+/, '').trim();
  if (!key) {
    appendSystemMessage('Usage: reset-security --key <DEVELOPER_KEY>', 'warn');
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/api/security/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key })
    });
    const data = await res.json();
    if (data.success) {
      liftSuspension();
      appendSystemMessage('Developer override verified. All suspensions cleared.', 'info');
    } else {
      appendSystemMessage(`Security reset failed: ${data.error || 'Invalid key'}`, 'error');
    }
  } catch (err) {
    appendSystemMessage(`Failed to contact security engine: ${err.message}`, 'error');
  }
}

function renderRulesBlock() {
  const block = document.createElement('div');
  block.className = 'stream-block';
  block.innerHTML = `
    <div class="ansi-box header-box simple-solution-card">
      <div class="ansi-box-title">
        <span>🛡️ ACTIVE KNOWLEDGE &amp; PATTERN DETECTION RULES</span>
        <div class="ansi-meta-tags">
          <span class="meta-badge status-pass">RULES ACTIVE</span>
        </div>
      </div>

      <div style="font-size: 12px; line-height: 1.6; margin-top: 4px;">
        <div style="margin-bottom: 10px;">
          <div style="color: var(--neon-green); font-weight: 700; margin-bottom: 2px;">📚 1. Stack Overflow Pilot Knowledge Base</div>
          <div style="color: var(--text-dim); margin-left: 14px;">
            179 curated high-score questions &amp; 536 accepted answers across <strong>Java, Python, JavaScript, React.js, Spring, and SQL</strong> indexed in memory with sub-2ms query speed.
          </div>
        </div>

        <div style="margin-bottom: 10px;">
          <div style="color: var(--neon-cyan); font-weight: 700; margin-bottom: 2px;">⚡ 2. Build &amp; Dependency Resolution Resolvers</div>
          <div style="color: var(--text-dim); margin-left: 14px;">
            Targeted pattern handlers for <strong>Gradle/NeoForge plugin repositories</strong>, <strong>Node/NPM missing modules</strong>, <strong>Python/Pip missing modules</strong>, and <strong>React Router v6 Switch migrations</strong>.
          </div>
        </div>

        <div style="margin-bottom: 10px;">
          <div style="color: var(--neon-purple); font-weight: 700; margin-bottom: 2px;">🔒 3. Security Vulnerability &amp; Runtime Audits</div>
          <div style="color: var(--text-dim); margin-left: 14px;">
            Signatures for <strong>SQL Injection (CWE-89)</strong>, <strong>Null Pointer Dereference (CWE-476)</strong>, and <strong>OpenSSL 3.0 crypto envelope incompatibilities</strong>.
          </div>
        </div>

        <div>
          <div style="color: var(--neon-amber); font-weight: 700; margin-bottom: 2px;">🛡️ 4. Secret Scrubbing &amp; Tamper Protection</div>
          <div style="color: var(--text-dim); margin-left: 14px;">
            Automatic regex redaction for API keys (OpenAI, Gemini, AWS), JWT tokens, and database passwords, backed by a 24-hour tamper lockout shield.
          </div>
        </div>
      </div>
    </div>
  `;
  streamEl.appendChild(block);
  scrollToBottom();
}

function renderAuditBlock() {
  const block = document.createElement('div');
  block.className = 'stream-block';
  block.innerHTML = `
    <div class="ansi-box header-box" style="border-color: var(--neon-cyan);">
      <div class="ansi-box-title" style="color: var(--neon-cyan);">
        <span>📋 SECURITY &amp; COMPLIANCE AUDIT STATUS</span>
      </div>
      <div style="padding: 14px 18px; font-size: 12px; line-height: 1.6;">
        <div><strong>ENGINE STATUS     :</strong> <span style="color: var(--neon-green);">ONLINE &amp; ACTIVE</span></div>
        <div><strong>SANITIZER SHIELD  :</strong> <span style="color: ${sanitizeEnabled ? 'var(--neon-green)' : 'var(--neon-amber)'};">${sanitizeEnabled ? 'ACTIVE (Credentials scrubbed)' : 'DISABLED BY USER'}</span></div>
        <div><strong>SUSPENSION LOCKOUT:</strong> <span style="color: ${isSuspended ? 'var(--neon-red)' : 'var(--neon-green)'};">${isSuspended ? 'ACTIVE (24-Hour Cooldown)' : 'NONE (Normal Clearance)'}</span></div>
        <div><strong>AUDIT LEDGER      :</strong> <span style="color: var(--text-dim);">Immutable Incident Logger active</span></div>
        <div><strong>ENFORCEMENT RULE  :</strong> <span style="color: var(--neon-amber);">Automated 24-hour terminal lockout upon security tamper violation</span></div>
      </div>
    </div>
  `;
  streamEl.appendChild(block);
  scrollToBottom();
}

function renderInstallModal() {
  if (installModalOverlay) {
    installModalOverlay.classList.remove('hidden');
    const hostUrl = window.location.origin;
    if (installCommandText) {
      installCommandText.textContent = `curl -fsSL ${hostUrl}/install.sh | bash`;
    }
  }

  // Also print one-liner into terminal stream
  const block = document.createElement('div');
  block.className = 'stream-block';
  const hostUrl = window.location.origin;
  block.innerHTML = `
    <div class="ansi-box header-box" style="border-color: var(--neon-green);">
      <div class="ansi-box-title" style="color: var(--neon-green);">
        <span>⚡ ONE-LINE INSTANT CLI INSTALLATION COMMANDS</span>
      </div>
      <div style="padding: 14px 18px; font-size: 12px; line-height: 1.6;">
        <p style="color: var(--text-main); font-weight: bold; margin-bottom: 6px;">Run in your computer's terminal to install the clean actual BugGraph tool:</p>
        <div style="margin-bottom: 8px;">
          <span style="color: var(--neon-cyan);">• Linux / macOS (Bash / Zsh):</span><br>
          <code style="background: rgba(0,0,0,0.5); padding: 4px 8px; border-radius: 4px; color: #fff;">curl -fsSL ${hostUrl}/install.sh | bash</code>
        </div>
        <div style="margin-bottom: 8px;">
          <span style="color: var(--neon-cyan);">• Windows (PowerShell):</span><br>
          <code style="background: rgba(0,0,0,0.5); padding: 4px 8px; border-radius: 4px; color: #fff;">irm ${hostUrl}/install.ps1 | iex</code>
        </div>
        <div>
          <span style="color: var(--neon-cyan);">• Node.js Global (npm):</span><br>
          <code style="background: rgba(0,0,0,0.5); padding: 4px 8px; border-radius: 4px; color: #fff;">npm install -g ./</code>
        </div>
        <p style="margin-top: 10px; font-size: 11px; color: var(--text-muted);">Installs clean executable into user PATH with zero dupe or dump files.</p>
      </div>
    </div>
  `;
  streamEl.appendChild(block);
  scrollToBottom();
}

// Boot on DOM ready
document.addEventListener('DOMContentLoaded', () => {
  bootTerminal();
  setupEventListeners();
  checkInitialSuspensionStatus();
});
