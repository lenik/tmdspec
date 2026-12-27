// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

// Minimal WASI preview 1 runtime with an in-memory filesystem.
const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { ignoreBOM: true });
const E = {
  BADF: 8, EXIST: 20, INVAL: 28, ISDIR: 31, NOENT: 44,
  NOSYS: 52, NOTDIR: 54, NOTEMPTY: 55, FBIG: 22,
};
const DIR = 3, FILE = 4, CHAR = 2;
const ALL_RIGHTS = (1n << 30n) - 1n;
const MAX_FILE = 32 * 1024 * 1024;
const MAX_OUTPUT = 2 * 1024 * 1024;

class FsError extends Error {
  constructor(code) { super(`WASI error ${code}`); this.code = code; }
}
class Exit extends Error {
  constructor(code) { super(`exit ${code}`); this.code = code; }
}
function fail(code) { throw new FsError(code); }

function parentOf(p) {
  const i = p.lastIndexOf("/");
  return i <= 0 ? "/" : p.slice(0, i);
}
function baseOf(p) { return p.slice(p.lastIndexOf("/") + 1); }

export function runWasi(module, { args, env, files }) {
  let memory;
  const bytes = () => new Uint8Array(memory.buffer);
  const view = () => new DataView(memory.buffer);
  const u32 = (p) => view().getUint32(p >>> 0, true);
  const set32 = (p, v) => view().setUint32(p >>> 0, v, true);
  const set64 = (p, v) => view().setBigUint64(p >>> 0, BigInt(v), true);
  const str = (p, n) => dec.decode(bytes().subarray(p >>> 0, (p >>> 0) + (n >>> 0)));
  const now = () => BigInt(Date.now()) * 1000000n;

  let inode = 1;
  const tree = new Map();
  const make = (type, content = new Uint8Array(), p = "") => {
    const node = { type, data: content, inode: inode++, time: now(), path: p };
    return node;
  };
  tree.set("/", make(DIR, undefined, "/"));
  const mkdir = (p) => {
    if (!tree.has(p)) tree.set(p, make(DIR, undefined, p));
  };
  for (const p of ["/.tmd-runtime", "/tmp"]) mkdir(p);
  for (const [name, content] of Object.entries(files)) {
    tree.set("/" + name, make(FILE, typeof content === "string" ? enc.encode(content) : content.slice()));
  }

  const fds = new Map();
  let nextFd = 4;
  for (let i = 0; i < 3; i++) fds.set(i, { node: make(CHAR), pos: 0, flags: 0 });
  fds.set(3, { node: tree.get("/"), pos: 0, flags: 0, rights: ALL_RIGHTS });
  const output = { 1: [], 2: [] };
  let outputSize = 0;

  const getFd = (fd) => fds.get(fd) || fail(E.BADF);
  const resolve = (fd, p, n) => {
    const dir = getFd(fd).node;
    if (dir.type !== DIR) fail(E.NOTDIR);
    const input = str(p, n);
    const parts = input.startsWith("/") ? [] : dir.path.split("/").filter(Boolean);
    for (const part of input.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") parts.pop();
      else parts.push(part);
    }
    return "/" + parts.join("/");
  };
  const lookup = (p) => tree.get(p) || fail(E.NOENT);
  const parentExists = (p) => {
    const parent = lookup(parentOf(p));
    if (parent.type !== DIR) fail(E.NOTDIR);
  };
  const resize = (node, size) => {
    if (node.type === DIR) fail(E.ISDIR);
    if (size < 0) fail(E.INVAL);
    if (size > MAX_FILE) fail(E.FBIG);
    const data = new Uint8Array(size);
    data.set(node.data.subarray(0, Math.min(size, node.data.length)));
    node.data = data;
    node.time = now();
  };
  const stat = (node, p) => {
    p >>>= 0;
    bytes().fill(0, p, p + 64);
    set64(p + 8, node.inode);
    view().setUint8(p + 16, node.type);
    set64(p + 24, 1);
    set64(p + 32, node.data.length);
    set64(p + 40, node.time);
    set64(p + 48, node.time);
    set64(p + 56, node.time);
    return 0;
  };
  const setTimes = (node, atim, mtim, flags) => {
    if (flags & 4) node.time = BigInt(mtim);
    if (flags & 8) node.time = now();
    return 0;
  };
  const vectors = (p, n) => {
    const result = [];
    for (let i = 0; i < n; i++) result.push([u32(p + i * 8), u32(p + i * 8 + 4)]);
    return result;
  };
  const strings = (list) => list.map((s) => {
    const b = enc.encode(s);
    const z = new Uint8Array(b.length + 1);
    z.set(b);
    return z;
  });
  const argv = strings(args);
  const envv = strings(Object.entries(env).map(([k, v]) => `${k}=${v}`));
  const sizes = (list, count, size) => {
    set32(count, list.length);
    set32(size, list.reduce((n, b) => n + b.length, 0));
    return 0;
  };
  const writeStrings = (list, pointers, buffer) => {
    pointers >>>= 0;
    buffer >>>= 0;
    list.forEach((b, i) => {
      set32(pointers + i * 4, buffer);
      bytes().set(b, buffer);
      buffer += b.length;
    });
    return 0;
  };
  const read = (f, iovs, n, pos, out) => {
    if (f.node.type === DIR) fail(E.ISDIR);
    let total = 0;
    for (const [p, len] of vectors(iovs, n)) {
      const chunk = f.node.data.subarray(pos + total, pos + total + len);
      bytes().set(chunk, p);
      total += chunk.length;
      if (chunk.length < len) break;
    }
    set32(out, total);
    return total;
  };
  const write = (f, iovs, n, pos, out) => {
    if (f.node.type === DIR) fail(E.ISDIR);
    let total = 0;
    for (const [p, len] of vectors(iovs, n)) {
      const end = pos + total + len;
      if (end > MAX_FILE) fail(E.FBIG);
      if (end > f.node.data.length) resize(f.node, end);
      f.node.data.set(bytes().subarray(p, p + len), pos + total);
      total += len;
    }
    f.node.time = now();
    set32(out, total);
    return total;
  };
  const remove = (fd, p, n, directory) => {
    const path = resolve(fd, p, n);
    const node = lookup(path);
    if (directory) {
      if (node.type !== DIR) fail(E.NOTDIR);
      if (path === "/" || [...tree.keys()].some((k) => k !== path && parentOf(k) === path)) fail(E.NOTEMPTY);
    } else if (node.type === DIR) fail(E.ISDIR);
    tree.delete(path);
    return 0;
  };

  const wasi = {
    args_sizes_get: (a, b) => sizes(argv, a, b),
    args_get: (a, b) => writeStrings(argv, a, b),
    environ_sizes_get: (a, b) => sizes(envv, a, b),
    environ_get: (a, b) => writeStrings(envv, a, b),
    clock_res_get: (_id, p) => { set64(p, 1000000); return 0; },
    clock_time_get: (id, _precision, p) => {
      set64(p, id === 0 ? now() : BigInt(Math.floor(performance.now() * 1000000)));
      return 0;
    },
    random_get: (p, n) => {
      p >>>= 0;
      for (let offset = 0; offset < n; offset += 65536) {
        crypto.getRandomValues(bytes().subarray(p + offset, p + Math.min(n, offset + 65536)));
      }
      return 0;
    },
    proc_exit: (code) => { throw new Exit(code); },
    sched_yield: () => 0,
    fd_prestat_get: (fd, p) => {
      if (fd !== 3) return E.BADF;
      p >>>= 0;
      bytes().fill(0, p, p + 8);
      set32(p + 4, 1);
      return 0;
    },
    fd_prestat_dir_name: (fd, p, n) => {
      if (fd !== 3) return E.BADF;
      if (n < 1) return E.INVAL;
      bytes()[p >>> 0] = 47;
      return 0;
    },
    fd_close: (fd) => fds.delete(fd) ? 0 : E.BADF,
    fd_fdstat_get: (fd, p) => {
      const f = getFd(fd);
      p >>>= 0;
      bytes().fill(0, p, p + 24);
      view().setUint8(p, f.node.type);
      view().setUint16(p + 2, f.flags, true);
      set64(p + 8, f.rights ?? ALL_RIGHTS);
      set64(p + 16, ALL_RIGHTS);
      return 0;
    },
    fd_fdstat_set_flags: (fd, flags) => { getFd(fd).flags = flags; return 0; },
    fd_fdstat_set_rights: () => 0,
    fd_filestat_get: (fd, p) => stat(getFd(fd).node, p),
    fd_filestat_set_size: (fd, size) => { resize(getFd(fd).node, Number(size)); return 0; },
    fd_filestat_set_times: (fd, a, m, flags) => setTimes(getFd(fd).node, a, m, flags),
    fd_sync: (fd) => { getFd(fd); return 0; },
    fd_datasync: (fd) => { getFd(fd); return 0; },
    fd_advise: (fd) => { getFd(fd); return 0; },
    fd_allocate: (fd, offset, len) => {
      const node = getFd(fd).node;
      const end = Number(offset + len);
      if (end > node.data.length) resize(node, end);
      return 0;
    },
    fd_read: (fd, iovs, n, out) => {
      const f = getFd(fd);
      f.pos += read(f, iovs, n, f.pos, out);
      return 0;
    },
    fd_pread: (fd, iovs, n, offset, out) => {
      read(getFd(fd), iovs, n, Number(offset), out);
      return 0;
    },
    fd_write: (fd, iovs, n, out) => {
      const f = getFd(fd);
      if (fd === 1 || fd === 2) {
        let total = 0;
        for (const [p, len] of vectors(iovs, n)) {
          outputSize += len;
          if (outputSize > MAX_OUTPUT) throw new Error("The query produced too much output. Add a condition or a smaller limit.");
          output[fd].push(bytes().slice(p, p + len));
          total += len;
        }
        set32(out, total);
        return 0;
      }
      if (fd === 0) return E.BADF;
      if (f.flags & 1) f.pos = f.node.data.length;
      f.pos += write(f, iovs, n, f.pos, out);
      return 0;
    },
    fd_pwrite: (fd, iovs, n, offset, out) => {
      write(getFd(fd), iovs, n, Number(offset), out);
      return 0;
    },
    fd_seek: (fd, offset, whence, out) => {
      const f = getFd(fd);
      const base = whence === 0 ? 0 : whence === 1 ? f.pos : whence === 2 ? f.node.data.length : NaN;
      const pos = base + Number(offset);
      if (!Number.isFinite(pos) || pos < 0) return E.INVAL;
      f.pos = pos;
      set64(out, pos);
      return 0;
    },
    fd_tell: (fd, out) => { set64(out, getFd(fd).pos); return 0; },
    fd_readdir: (fd, p, len, cookie, out) => {
      const dir = getFd(fd).node;
      if (dir.type !== DIR) return E.NOTDIR;
      const entries = [...tree.entries()]
        .filter(([k]) => k !== "/" && parentOf(k) === dir.path)
        .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
      p >>>= 0;
      len >>>= 0;
      let used = 0;
      for (let i = Number(cookie); i < entries.length && used < len; i++) {
        const [path, node] = entries[i];
        const name = enc.encode(baseOf(path));
        const entry = new Uint8Array(24 + name.length);
        const v = new DataView(entry.buffer);
        v.setBigUint64(0, BigInt(i + 1), true);
        v.setBigUint64(8, BigInt(node.inode), true);
        v.setUint32(16, name.length, true);
        v.setUint8(20, node.type);
        entry.set(name, 24);
        const count = Math.min(entry.length, len - used);
        bytes().set(entry.subarray(0, count), p + used);
        used += count;
      }
      set32(out, used);
      return 0;
    },
    fd_renumber: (from, to) => {
      const f = getFd(from);
      fds.set(to, f);
      if (from !== to) fds.delete(from);
      return 0;
    },
    path_open: (fd, _dirflags, p, n, oflags, rights, _inherit, fdflags, out) => {
      const path = resolve(fd, p, n);
      let node = tree.get(path);
      if (node && (oflags & 1) && (oflags & 4)) return E.EXIST;
      if (!node) {
        if (!(oflags & 1)) return E.NOENT;
        parentExists(path);
        node = make(FILE);
        tree.set(path, node);
      }
      if ((oflags & 2) && node.type !== DIR) return E.NOTDIR;
      if (oflags & 8) resize(node, 0);
      const id = nextFd++;
      // Preserve the access mode requested by the caller, while granting
      // auxiliary rights that the runtime supports for every descriptor.
      const access = (1n << 1n) | (1n << 6n);
      const granted = (ALL_RIGHTS & ~access) | (BigInt(rights) & access);
      fds.set(id, { node, pos: 0, flags: fdflags, rights: granted });
      set32(out, id);
      return 0;
    },
    path_filestat_get: (fd, _flags, p, n, out) => stat(lookup(resolve(fd, p, n)), out),
    path_filestat_set_times: (fd, _flags, p, n, a, m, flags) => setTimes(lookup(resolve(fd, p, n)), a, m, flags),
    path_readlink: (fd, p, n) => {
      lookup(resolve(fd, p, n));
      return E.INVAL;
    },
    path_create_directory: (fd, p, n) => {
      const path = resolve(fd, p, n);
      if (tree.has(path)) return E.EXIST;
      parentExists(path);
      mkdir(path);
      return 0;
    },
    path_remove_directory: (fd, p, n) => remove(fd, p, n, true),
    path_unlink_file: (fd, p, n) => remove(fd, p, n, false),
    path_rename: (fd, p, n, newFd, newP, newN) => {
      const from = resolve(fd, p, n);
      const to = resolve(newFd, newP, newN);
      const node = lookup(from);
      parentExists(to);
      if (from === to) return 0;
      if (from === "/" || to === "/" || to.startsWith(from + "/")) return E.INVAL;
      const target = tree.get(to);
      if (target && target.type === DIR && node.type !== DIR) return E.ISDIR;
      if (target && target.type !== DIR && node.type === DIR) return E.NOTDIR;
      tree.delete(from);
      tree.set(to, node);
      if (node.type === DIR) {
        node.path = to;
        for (const [key, child] of [...tree.entries()]) {
          if (key.startsWith(from + "/")) {
            tree.delete(key);
            const next = to + key.slice(from.length);
            tree.set(next, child);
            if (child.type === DIR) child.path = next;
          }
        }
      }
      return 0;
    },
    path_link: (fd, _flags, p, n, newFd, newP, newN) => {
      const from = resolve(fd, p, n);
      const to = resolve(newFd, newP, newN);
      const node = lookup(from);
      if (tree.has(to)) return E.EXIST;
      parentExists(to);
      tree.set(to, node);
      return 0;
    },
    poll_oneoff: (input, out, n, count) => {
      if (!n) { set32(count, 0); return 0; }
      input >>>= 0;
      out >>>= 0;
      bytes().fill(0, out, out + 32);
      view().setBigUint64(out, view().getBigUint64(input, true), true);
      view().setUint8(out + 10, view().getUint8(input + 8));
      set32(count, 1);
      return 0;
    },
  };

  const wrapped = {};
  for (const [name, fn] of Object.entries(wasi)) {
    wrapped[name] = (...a) => {
      try { return fn(...a); }
      catch (e) {
        if (e instanceof FsError) return e.code;
        throw e;
      }
    };
  }
  const imports = { wasi_snapshot_preview1: wrapped };
  for (const item of WebAssembly.Module.imports(module)) {
    if (item.module !== "wasi_snapshot_preview1" || !wrapped[item.name]) {
      throw new Error(`Unsupported WebAssembly import: ${item.module}.${item.name}`);
    }
  }
  const instance = new WebAssembly.Instance(module, imports);
  memory = instance.exports.memory;
  const collect = (chunks) => {
    const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let offset = 0;
    for (const c of chunks) { all.set(c, offset); offset += c.length; }
    return dec.decode(all);
  };
  let code = 0;
  try {
    instance.exports._start();
  } catch (e) {
    if (e instanceof Exit) code = e.code;
    else {
      const details = collect(output[2]).trim();
      throw new Error(details || (e instanceof Error ? e.message : String(e)));
    }
  }
  const resultFiles = {};
  for (const [p, node] of tree) {
    if (node.type === FILE && parentOf(p) === "/") resultFiles[p.slice(1)] = dec.decode(node.data);
  }
  return { code, stdout: collect(output[1]), stderr: collect(output[2]), files: resultFiles };
}
