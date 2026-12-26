'use strict';

const { spawn } = require('child_process');
const os = require('os');
const path = require('path');

function expand(p) {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function runOnce(executable, args, input, options = {}) {
  return new Promise((resolve, reject) => {
    let command = expand(executable);
    let argv = args.slice();
    const env = { ...process.env };
    if (/\.(?:cjs|mjs|js)$/i.test(command)) {
      // Run JavaScript CLIs without requiring an executable bit.
      if (process.versions.electron) {
        command = 'node';
      } else {
        command = process.execPath;
      }
      argv.unshift(expand(executable));
    }
    let child;
    try {
      child = spawn(command, argv, {
        cwd: options.cwd,
        env,
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });
    } catch (err) {
      reject(err);
      return;
    }
    const out = [];
    const err = [];
    let size = 0;
    let failure = null;
    const timer = setTimeout(() => {
      failure = new Error(`${executable} timed out`);
      child.kill();
    }, options.timeout || 10000);
    child.stdout.on('data', (d) => {
      size += d.length;
      if (size > 20 * 1024 * 1024) {
        failure = new Error(`${executable} produced too much output`);
        child.kill();
      } else out.push(d);
    });
    child.stderr.on('data', (d) => {
      if (err.reduce((n, b) => n + b.length, 0) < 1024 * 1024) err.push(d);
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (failure) return reject(failure);
      if (signal) return reject(new Error(`${executable} terminated by ${signal}`));
      resolve({
        code,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8')
      });
    });
    child.stdin.on('error', () => { /* The process may exit before reading stdin. */ });
    child.stdin.end(input == null ? '' : input, 'utf8');
  });
}

async function run(configured, args, input, options = {}) {
  const executable = configured && configured.trim() ? configured.trim() : 'tmdspec';
  try {
    return await runOnce(executable, args, input, options);
  } catch (e) {
    if (e.code === 'ENOENT' && executable === 'tmdspec') {
      return runOnce('tmdlint', args, input, options);
    }
    throw e;
  }
}

function parseOutput(result, executable = 'tmdspec') {
  if (result.code !== 0 && result.code !== 1) {
    throw new Error(result.stderr.trim() || `${executable} exited with code ${result.code}`);
  }
  try {
    return JSON.parse(result.stdout);
  } catch (e) {
    throw new Error(`Invalid JSON from ${executable}: ${result.stderr.trim() || e.message}`);
  }
}

async function lint(configured, text, filename, options) {
  const args = ['lint', '--format', 'json', '--stdin'];
  if (filename) args.push(filename);
  const result = await run(configured, args, text, options);
  const data = parseOutput(result, configured || 'tmdspec');
  if (!data || !Array.isArray(data.files)) throw new Error('Invalid lint response: expected a files array');
  return data.files.flatMap((f) => Array.isArray(f.diagnostics) ? f.diagnostics : []);
}

async function complete(configured, text, line, column, options) {
  const result = await run(configured, [
    'complete', '--format', 'json', '--stdin', '--line', String(line), '--column', String(column)
  ], text, options);
  const data = parseOutput(result, configured || 'tmdspec');
  if (!Array.isArray(data)) throw new Error('Invalid completion response: expected an array');
  return data;
}

function resolvePath(configured, base) {
  if (!configured) return 'tmdspec';
  const p = expand(configured.trim());
  if (base && !path.isAbsolute(p) && (p.includes('/') || p.includes('\\'))) return path.resolve(base, p);
  return p;
}

module.exports = { run, lint, complete, resolvePath };
