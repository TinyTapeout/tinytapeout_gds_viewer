async function Module(moduleArg = {}) {
  var Module = moduleArg;
  const ENVIRONMENT_IS_WEB = false;
  const ENVIRONMENT_IS_WORKER = true;
  var programArgs = [];
  var thisProgram = './this.program';
  var quit_ = (status, toThrow) => {
    throw toThrow;
  };
  var _scriptName = import.meta.url;
  var scriptDirectory = '';
  function locateFile(path) {
    if (Module['locateFile']) return Module['locateFile'](path, scriptDirectory);
    return scriptDirectory + path;
  }
  var readAsync, readBinary;
  if (ENVIRONMENT_IS_WEB || ENVIRONMENT_IS_WORKER) {
    try {
      scriptDirectory = new URL('.', _scriptName).href;
    } catch {}
    if (ENVIRONMENT_IS_WORKER)
      readBinary = (url) => {
        var xhr = new XMLHttpRequest();
        xhr.open('GET', url, false);
        xhr.responseType = 'arraybuffer';
        xhr.send(null);
        return new Uint8Array(xhr.response);
      };
    readAsync = async (url) => {
      var response = await fetch(url, { credentials: 'same-origin' });
      if (response.ok) return response.arrayBuffer();
      throw new Error(response.status + ' : ' + response.url);
    };
  }
  var out = console.log.bind(console);
  var err = console.error.bind(console);
  var dynamicLibraries = [];
  var wasmBinary;
  var wasmModule;
  var ABORT = false;
  var EXITSTATUS;
  class EmscriptenEH {}
  class EmscriptenSjLj extends EmscriptenEH {}
  var runtimeInitialized = false;
  function getMemoryBuffer() {
    return wasmMemory.buffer;
  }
  function updateMemoryViews() {
    if (HEAP8?.buffer?.resizable) return;
    var b = getMemoryBuffer();
    HEAP8 = new Int8Array(b);
    HEAP16 = new Int16Array(b);
    HEAPU8 = new Uint8Array(b);
    HEAPU16 = new Uint16Array(b);
    Module['HEAP32'] = HEAP32 = new Int32Array(b);
    HEAPU32 = new Uint32Array(b);
    Module['HEAPF32'] = HEAPF32 = new Float32Array(b);
    HEAPF64 = new Float64Array(b);
    HEAP64 = new BigInt64Array(b);
    HEAPU64 = new BigUint64Array(b);
  }
  var __RELOC_FUNCS__ = [];
  function preRun() {
    var preRun = Module['preRun'];
    if (preRun) {
      if (typeof preRun === 'function') preRun = [preRun];
      onPreRuns.push(...preRun);
    }
    callRuntimeCallbacks(onPreRuns);
  }
  function initRuntime() {
    runtimeInitialized = true;
    callRuntimeCallbacks(__RELOC_FUNCS__);
    if (!Module['noFSInit'] && !FS.initialized) FS.init();
    TTY.init();
    wasmExports['__wasm_call_ctors']();
    callRuntimeCallbacks(onPostCtors);
    FS.ignorePermissions = false;
  }
  function postRun() {
    var postRun = Module['postRun'];
    if (postRun) {
      if (typeof postRun === 'function') postRun = [postRun];
      onPostRuns.push(...postRun);
    }
    callRuntimeCallbacks(onPostRuns);
  }
  function abort(what) {
    Module['onAbort']?.(what);
    what = `Aborted(${what})`;
    err(what);
    ABORT = true;
    what += '. Build with -sASSERTIONS for more info.';
    throw new WebAssembly.RuntimeError(what);
  }
  var wasmBinaryFile;
  function findWasmBinary() {
    if (Module['locateFile']) return locateFile('gds_processor.wasm');
    return new URL('gds_processor.wasm', import.meta.url).href;
  }
  function getBinarySync(file) {
    if (readBinary) return readBinary(file);
    throw 'both async and sync fetching of the wasm failed';
  }
  async function getWasmBinary(binaryFile) {
    if (!wasmBinary)
      try {
        return await readAsync(binaryFile);
      } catch {}
    return getBinarySync(binaryFile);
  }
  async function instantiateArrayBuffer(binaryFile, imports) {
    try {
      var binary = await getWasmBinary(binaryFile);
      var instance = await WebAssembly.instantiate(binary, imports);
      return instance;
    } catch (reason) {
      err(`failed to asynchronously prepare wasm: ${reason}`);
      abort(reason);
    }
  }
  async function instantiateAsync(binary, binaryFile, imports) {
    if (!binary)
      try {
        var response = fetch(binaryFile, { credentials: 'same-origin' });
        var instantiationResult = await WebAssembly.instantiateStreaming(response, imports);
        return instantiationResult;
      } catch (reason) {
        err(`wasm streaming compile failed: ${reason}`);
        err('falling back to ArrayBuffer instantiation');
      }
    return instantiateArrayBuffer(binaryFile, imports);
  }
  function getWasmImports() {
    var GOTProxyHandler = new Proxy(new Set([]), GOTHandler);
    var imports = {
      env: wasmImports,
      wasi_snapshot_preview1: wasmImports,
      'GOT.mem': GOTProxyHandler,
      'GOT.func': GOTProxyHandler,
    };
    return imports;
  }
  async function createWasm() {
    async function receiveInstance(instance) {
      wasmExports = instance.exports;
      var origExports = wasmExports;
      mergeLibSymbols(wasmExports, 'main');
      var metadata = getDylinkMetadata(wasmModule);
      if (metadata.neededDynlibs)
        dynamicLibraries = metadata.neededDynlibs.concat(dynamicLibraries);
      wasmExports = applySignatureConversions(wasmExports);
      assignWasmExports(wasmExports);
      updateGOT(origExports);
      updateMemoryViews();
      LDSO.init();
      await loadDylibs();
      return wasmExports;
    }
    var info = getWasmImports();
    var instantiateWasm = Module['instantiateWasm'];
    if (instantiateWasm)
      return new Promise((resolve) => {
        instantiateWasm(info, (inst, mod) => {
          wasmModule = mod;
          resolve(receiveInstance(inst));
        });
      });
    wasmBinaryFile ??= findWasmBinary();
    var result = await instantiateAsync(wasmBinary, wasmBinaryFile, info);
    wasmModule = result.module;
    return receiveInstance(result.instance);
  }
  class ExitStatus {
    name = 'ExitStatus';
    constructor(status) {
      this.message = `Program terminated with exit(${status})`;
      this.status = status;
    }
  }
  const UNDEFINED_ADDR = -1;
  var GOT = {};
  const POINTER_WASM_TYPE = 'i32';
  var getGOTEntry = (symName) => {
    var entry = GOT[symName];
    if (!entry)
      entry = GOT[symName] = new WebAssembly.Global(
        { value: POINTER_WASM_TYPE, mutable: true },
        UNDEFINED_ADDR,
      );
    return entry;
  };
  var unresolvedSymbols = new Set();
  var GOTHandler = {
    get(weakImports, symName) {
      var rtn = getGOTEntry(symName);
      if (rtn.value == UNDEFINED_ADDR) unresolvedSymbols.add(symName);
      if (!weakImports.has(symName)) rtn.required = true;
      return rtn;
    },
  };
  var HEAP16;
  var HEAP32;
  var HEAP64;
  var HEAP8;
  var HEAPF32;
  var HEAPF64;
  var HEAPU16;
  var HEAPU32;
  var HEAPU64;
  var HEAPU8;
  var callRuntimeCallbacks = (callbacks) => {
    while (callbacks.length > 0) callbacks.shift()(Module);
  };
  var onPostRuns = [];
  var onPreRuns = [];
  var UTF8Decoder = globalThis.TextDecoder && new TextDecoder();
  var findStringEnd = (heapOrArray, idx, maxBytesToRead, ignoreNul) => {
    var maxIdx = idx + maxBytesToRead;
    if (ignoreNul) return maxIdx;
    while (heapOrArray[idx] && !(idx >= maxIdx)) ++idx;
    return idx;
  };
  var UTF8ArrayToString = (heapOrArray, idx = 0, maxBytesToRead, ignoreNul) => {
    idx >>>= 0;
    var endPtr = findStringEnd(heapOrArray, idx, maxBytesToRead, ignoreNul);
    if (endPtr - idx > 16 && heapOrArray.buffer && UTF8Decoder)
      return UTF8Decoder.decode(heapOrArray.subarray(idx, endPtr));
    var str = '';
    while (idx < endPtr) {
      var u0 = heapOrArray[idx++];
      if (!(u0 & 128)) {
        str += String.fromCharCode(u0);
        continue;
      }
      var u1 = heapOrArray[idx++] & 63;
      if ((u0 & 224) == 192) {
        str += String.fromCharCode(((u0 & 31) << 6) | u1);
        continue;
      }
      var u2 = heapOrArray[idx++] & 63;
      if ((u0 & 240) == 224) u0 = ((u0 & 15) << 12) | (u1 << 6) | u2;
      else u0 = ((u0 & 7) << 18) | (u1 << 12) | (u2 << 6) | (heapOrArray[idx++] & 63);
      if (u0 < 65536) str += String.fromCharCode(u0);
      else {
        var ch = u0 - 65536;
        str += String.fromCharCode(55296 | (ch >> 10), 56320 | (ch & 1023));
      }
    }
    return str;
  };
  var getDylinkMetadata = (binary) => {
    var offset = 0;
    var end = 0;
    function getU8() {
      return binary[offset++];
    }
    function getLEB() {
      var ret = 0;
      var mul = 1;
      while (1) {
        var byte = binary[offset++];
        ret += (byte & 127) * mul;
        mul *= 128;
        if (!(byte & 128)) break;
      }
      return ret;
    }
    function getString() {
      var len = getLEB();
      offset += len;
      return UTF8ArrayToString(binary, offset - len, len);
    }
    function getStringList() {
      var count = getLEB();
      var rtn = [];
      while (count--) rtn.push(getString());
      return rtn;
    }
    function failIf(condition, message) {
      if (condition) throw new Error(message);
    }
    if (binary instanceof WebAssembly.Module) {
      var dylinkSection = WebAssembly.Module.customSections(binary, 'dylink.0');
      failIf(!dylinkSection.length, 'need dylink section');
      binary = new Uint8Array(dylinkSection[0]);
      end = binary.length;
    } else {
      var int32View = new Uint32Array(new Uint8Array(binary.subarray(0, 24)).buffer);
      var magicNumberFound = int32View[0] == 1836278016;
      failIf(!magicNumberFound, 'need to see wasm magic number');
      failIf(binary[8], 'need the dylink section to be first');
      offset = 9;
      var section_size = getLEB();
      end = offset + section_size;
      var name = getString();
      failIf(name !== 'dylink.0');
    }
    var customSection = {
      neededDynlibs: [],
      tlsExports: new Set(),
      weakImports: new Set(),
      runtimePaths: [],
    };
    while (offset < end) {
      var subsectionType = getU8();
      var subsectionSize = getLEB();
      if (subsectionType === 1) {
        customSection.memorySize = getLEB();
        customSection.memoryAlign = getLEB();
        customSection.tableSize = getLEB();
        customSection.tableAlign = getLEB();
      } else if (subsectionType === 2) customSection.neededDynlibs = getStringList();
      else if (subsectionType === 3) {
        var count = getLEB();
        while (count--) {
          var symname = getString();
          var flags = getLEB();
          if (flags & 256) customSection.tlsExports.add(symname);
        }
      } else if (subsectionType === 4) {
        count = getLEB();
        while (count--) {
          getString();
          symname = getString();
          flags = getLEB();
          if ((flags & 3) == 1) customSection.weakImports.add(symname);
        }
      } else if (subsectionType === 5) customSection.runtimePaths = getStringList();
      else if (subsectionType === 6) {
        var arch = getString();
        failIf(arch !== 'wasm32', `incorrect architecture (${arch} vs wasm32)`);
      } else offset += subsectionSize;
    }
    return customSection;
  };
  const EACCES = 2;
  const EAGAIN = 6;
  const EBADF = 8;
  const EBUSY = 10;
  const EEXIST = 20;
  const EFBIG = 22;
  const EINVAL = 28;
  const EIO = 29;
  const EISDIR = 31;
  const ELOOP = 32;
  const EMFILE = 33;
  const EMLINK = 34;
  const ENODEV = 43;
  const ENOENT = 44;
  const ENOMEM = 48;
  const ENOSYS = 52;
  const ENOTDIR = 54;
  const ENOTEMPTY = 55;
  const ENOTTY = 59;
  const EPERM = 63;
  const ESPIPE = 70;
  const EXDEV = 75;
  const FS_MAX_OPEN_FDS = 4096;
  var FS_createDataFile = (...args) => FS.createDataFile(...args);
  var preloadPlugins = [];
  var FS_handledByPreloadPlugin = async (byteArray, fullname) => {
    if (typeof Browser !== 'undefined') Browser.init();
    for (var plugin of preloadPlugins)
      if (plugin['canHandle'](fullname)) return plugin['handle'](byteArray, fullname);
    return byteArray;
  };
  var PATH = {
    isAbs: (path) => path.charAt(0) === '/',
    splitPath: (filename) =>
      /^(\/?|)([\s\S]*?)((?:\.{1,2}|[^\/]+?|)(\.[^.\/]*|))(?:[\/]*)$/.exec(filename).slice(1),
    normalizeArray: (parts, allowAboveRoot) => {
      var up = 0;
      for (var i = parts.length - 1; i >= 0; i--) {
        var last = parts[i];
        if (last === '.') parts.splice(i, 1);
        else if (last === '..') {
          parts.splice(i, 1);
          up++;
        } else if (up) {
          parts.splice(i, 1);
          up--;
        }
      }
      if (allowAboveRoot) for (; up; up--) parts.unshift('..');
      return parts;
    },
    normalize: (path) => {
      var isAbsolute = PATH.isAbs(path),
        trailingSlash = path.slice(-1) === '/';
      path = PATH.normalizeArray(
        path.split('/').filter((p) => !!p),
        !isAbsolute,
      ).join('/');
      if (!path && !isAbsolute) path = '.';
      if (path && trailingSlash) path += '/';
      return (isAbsolute ? '/' : '') + path;
    },
    dirname: (path) => {
      var result = PATH.splitPath(path),
        root = result[0],
        dir = result[1];
      if (!root && !dir) return '.';
      if (dir) dir = dir.slice(0, -1);
      return root + dir;
    },
    basename: (path) => path && path.match(/([^\/]+|\/)\/*$/)[1],
    join: (...paths) => PATH.normalize(paths.join('/')),
    join2: (l, r) => PATH.normalize(l + '/' + r),
  };
  var PATH_FS = {
    resolve: (...args) => {
      var resolvedPath = '',
        resolvedAbsolute = false;
      for (var i = args.length - 1; i >= -1 && !resolvedAbsolute; i--) {
        var path = i >= 0 ? args[i] : FS.cwd();
        if (typeof path !== 'string')
          throw new TypeError('Arguments to path.resolve must be strings');
        else if (!path) return '';
        resolvedPath = path + '/' + resolvedPath;
        resolvedAbsolute = PATH.isAbs(path);
      }
      resolvedPath = PATH.normalizeArray(
        resolvedPath.split('/').filter((p) => !!p),
        !resolvedAbsolute,
      ).join('/');
      return (resolvedAbsolute ? '/' : '') + resolvedPath || '.';
    },
    relative: (from, to) => {
      from = PATH_FS.resolve(from).slice(1);
      to = PATH_FS.resolve(to).slice(1);
      function trim(arr) {
        var start = 0;
        for (; start < arr.length; start++) if (arr[start] !== '') break;
        var end = arr.length - 1;
        for (; end >= 0; end--) if (arr[end] !== '') break;
        if (start > end) return [];
        return arr.slice(start, end - start + 1);
      }
      var fromParts = trim(from.split('/'));
      var toParts = trim(to.split('/'));
      var length = Math.min(fromParts.length, toParts.length);
      var samePartsLength = length;
      for (var i = 0; i < length; i++)
        if (fromParts[i] !== toParts[i]) {
          samePartsLength = i;
          break;
        }
      var outputParts = [];
      for (i = samePartsLength; i < fromParts.length; i++) outputParts.push('..');
      outputParts = outputParts.concat(toParts.slice(samePartsLength));
      return outputParts.join('/');
    },
  };
  var dependenciesPromise = null;
  var dependenciesPromiseResolve = null;
  var resolveRunDependencies = async () => dependenciesPromise;
  var runDependencies = 0;
  var removeRunDependency = () => {
    runDependencies--;
    Module['monitorRunDependencies']?.(runDependencies);
    if (!runDependencies) dependenciesPromiseResolve();
  };
  var addRunDependency = () => {
    if (!runDependencies)
      dependenciesPromise = new Promise((resolve) => (dependenciesPromiseResolve = resolve));
    runDependencies++;
    Module['monitorRunDependencies']?.(runDependencies);
  };
  var asyncLoad = async (url) => {
    var arrayBuffer = await readAsync(url);
    return new Uint8Array(arrayBuffer);
  };
  var getUniqueRunDependency = (id) => id;
  var FS_preloadFile = async (
    parent,
    name,
    url,
    canRead,
    canWrite,
    dontCreateFile,
    canOwn,
    preFinish,
  ) => {
    var fullname = name ? PATH_FS.resolve(PATH.join2(parent, name)) : parent;
    var dep = getUniqueRunDependency(`cp ${fullname}`);
    addRunDependency(dep);
    try {
      var byteArray = url;
      if (typeof url === 'string') byteArray = await asyncLoad(url);
      byteArray = await FS_handledByPreloadPlugin(byteArray, fullname);
      preFinish?.();
      if (!dontCreateFile) FS_createDataFile(parent, name, byteArray, canRead, canWrite, canOwn);
    } finally {
      removeRunDependency(dep);
    }
  };
  var FS_createPreloadedFile = (
    parent,
    name,
    url,
    canRead,
    canWrite,
    onload,
    onerror,
    dontCreateFile,
    canOwn,
    preFinish,
  ) => {
    FS_preloadFile(parent, name, url, canRead, canWrite, dontCreateFile, canOwn, preFinish)
      .then(onload)
      .catch(onerror);
  };
  var lengthBytesUTF8 = (str) => {
    var len = 0;
    for (var i = 0; i < str.length; ++i) {
      var u = str.codePointAt(i);
      if (u <= 127) len++;
      else if (u <= 2047) len += 2;
      else if (u <= 65535) len += 3;
      else {
        len += 4;
        i++;
      }
    }
    return len;
  };
  var stringToUTF8Array = (str, heap, outIdx, maxBytesToWrite) => {
    outIdx >>>= 0;
    if (!(maxBytesToWrite > 0)) return 0;
    var startIdx = outIdx;
    var endIdx = outIdx + maxBytesToWrite - 1;
    for (var i = 0; i < str.length; ++i) {
      var u = str.codePointAt(i);
      if (u <= 127) {
        if (outIdx >= endIdx) break;
        heap[outIdx++ >>> 0] = u;
      } else if (u <= 2047) {
        if (outIdx + 1 >= endIdx) break;
        heap[outIdx++ >>> 0] = 192 | (u >> 6);
        heap[outIdx++ >>> 0] = 128 | (u & 63);
      } else if (u <= 65535) {
        if (outIdx + 2 >= endIdx) break;
        heap[outIdx++ >>> 0] = 224 | (u >> 12);
        heap[outIdx++ >>> 0] = 128 | ((u >> 6) & 63);
        heap[outIdx++ >>> 0] = 128 | (u & 63);
      } else {
        if (outIdx + 3 >= endIdx) break;
        heap[outIdx++ >>> 0] = 240 | (u >> 18);
        heap[outIdx++ >>> 0] = 128 | ((u >> 12) & 63);
        heap[outIdx++ >>> 0] = 128 | ((u >> 6) & 63);
        heap[outIdx++ >>> 0] = 128 | (u & 63);
        i++;
      }
    }
    heap[outIdx >>> 0] = 0;
    return outIdx - startIdx;
  };
  var intArrayFromString = (stringy, dontAddNull, length) => {
    var len = length > 0 ? length : lengthBytesUTF8(stringy) + 1;
    var u8array = new Array(len);
    var numBytesWritten = stringToUTF8Array(stringy, u8array, 0, u8array.length);
    if (dontAddNull) u8array.length = numBytesWritten;
    return u8array;
  };
  var FS_fileDataToTypedArray = (data) => {
    if (typeof data === 'string') data = intArrayFromString(data, true);
    if (!data.subarray) data = new Uint8Array(data);
    return data;
  };
  const S_IRUGO = 292;
  const S_IWUGO = 146;
  const S_IXUGO = 73;
  var FS_getMode = (canRead, canWrite) => {
    var mode = 0;
    if (canRead) mode |= S_IRUGO | S_IXUGO;
    if (canWrite) mode |= S_IWUGO;
    return mode;
  };
  const O_APPEND = 1024;
  const O_CREAT = 64;
  const O_RDONLY = 0;
  const O_RDWR = 2;
  const O_TRUNC = 512;
  const O_WRONLY = 1;
  var FS_modeStringToFlags = (str) => {
    if (typeof str !== 'string') return str;
    var flagModes = {
      r: O_RDONLY,
      'r+': O_RDWR,
      w: O_TRUNC | O_CREAT | O_WRONLY,
      'w+': O_TRUNC | O_CREAT | O_RDWR,
      a: O_APPEND | O_CREAT | O_WRONLY,
      'a+': O_APPEND | O_CREAT | O_RDWR,
    };
    var flags = flagModes[str];
    if (typeof flags === 'undefined') throw new Error(`Unknown file open mode: ${str}`);
    return flags;
  };
  const MAP_PRIVATE = 2;
  const SEEK_CUR = 1;
  const SEEK_END = 2;
  const S_IFDIR = 16384;
  const S_IFLNK = 40960;
  const S_IRWXUGO = 511;
  var mmapAlloc = () => {
    abort();
  };
  var MEMFS = {
    ops_table: null,
    mount(mount) {
      return MEMFS.createNode(null, '/', S_IFDIR | S_IRWXUGO, 0);
    },
    createNode(parent, name, mode, dev) {
      if (FS.isBlkdev(mode) || FS.isFIFO(mode)) throw new FS.ErrnoError(EPERM);
      MEMFS.ops_table ||= {
        dir: {
          node: {
            getattr: MEMFS.node_ops.getattr,
            setattr: MEMFS.node_ops.setattr,
            lookup: MEMFS.node_ops.lookup,
            mknod: MEMFS.node_ops.mknod,
            rename: MEMFS.node_ops.rename,
            unlink: MEMFS.node_ops.unlink,
            rmdir: MEMFS.node_ops.rmdir,
            readdir: MEMFS.node_ops.readdir,
            symlink: MEMFS.node_ops.symlink,
          },
          stream: { llseek: MEMFS.stream_ops.llseek },
        },
        file: {
          node: { getattr: MEMFS.node_ops.getattr, setattr: MEMFS.node_ops.setattr },
          stream: {
            llseek: MEMFS.stream_ops.llseek,
            read: MEMFS.stream_ops.read,
            write: MEMFS.stream_ops.write,
            mmap: MEMFS.stream_ops.mmap,
            msync: MEMFS.stream_ops.msync,
          },
        },
        link: {
          node: {
            getattr: MEMFS.node_ops.getattr,
            setattr: MEMFS.node_ops.setattr,
            readlink: MEMFS.node_ops.readlink,
          },
          stream: {},
        },
        chrdev: {
          node: { getattr: MEMFS.node_ops.getattr, setattr: MEMFS.node_ops.setattr },
          stream: FS.chrdev_stream_ops,
        },
      };
      var node = FS.createNode(parent, name, mode, dev);
      if (FS.isDir(node.mode)) {
        node.node_ops = MEMFS.ops_table.dir.node;
        node.stream_ops = MEMFS.ops_table.dir.stream;
        node.contents = {};
      } else if (FS.isFile(node.mode)) {
        node.node_ops = MEMFS.ops_table.file.node;
        node.stream_ops = MEMFS.ops_table.file.stream;
        node.usedBytes = 0;
        node.contents = MEMFS.emptyFileContents ??= new Uint8Array(0);
      } else if (FS.isLink(node.mode)) {
        node.node_ops = MEMFS.ops_table.link.node;
        node.stream_ops = MEMFS.ops_table.link.stream;
      } else if (FS.isChrdev(node.mode)) {
        node.node_ops = MEMFS.ops_table.chrdev.node;
        node.stream_ops = MEMFS.ops_table.chrdev.stream;
      }
      node.atime = node.mtime = node.ctime = Date.now();
      if (parent) {
        parent.contents[name] = node;
        parent.atime = parent.mtime = parent.ctime = node.atime;
      }
      return node;
    },
    getFileDataAsTypedArray(node) {
      return node.contents.subarray(0, node.usedBytes);
    },
    expandFileStorage(node, newCapacity) {
      var prevCapacity = node.contents.length;
      if (prevCapacity >= newCapacity) return;
      newCapacity = Math.max(
        newCapacity,
        (prevCapacity * (prevCapacity < 1048576 ? 2 : 1.125)) >>> 0,
      );
      if (prevCapacity) newCapacity = Math.max(newCapacity, 256);
      var oldContents = MEMFS.getFileDataAsTypedArray(node);
      node.contents = new Uint8Array(newCapacity);
      node.contents.set(oldContents);
    },
    resizeFileStorage(node, newSize) {
      if (node.usedBytes == newSize) return;
      var oldContents = node.contents;
      node.contents = new Uint8Array(newSize);
      node.contents.set(oldContents.subarray(0, Math.min(newSize, node.usedBytes)));
      node.usedBytes = newSize;
    },
    node_ops: {
      getattr(node) {
        var attr = {};
        attr.dev = FS.isChrdev(node.mode) ? node.id : 1;
        attr.ino = node.id;
        attr.mode = node.mode;
        attr.nlink = 1;
        attr.uid = 0;
        attr.gid = 0;
        attr.rdev = node.rdev;
        if (FS.isDir(node.mode)) attr.size = 4096;
        else if (FS.isFile(node.mode)) attr.size = node.usedBytes;
        else if (FS.isLink(node.mode)) attr.size = node.link.length;
        else attr.size = 0;
        attr.atime = new Date(node.atime);
        attr.mtime = new Date(node.mtime);
        attr.ctime = new Date(node.ctime);
        attr.blksize = 4096;
        attr.blocks = Math.ceil(attr.size / attr.blksize);
        return attr;
      },
      setattr(node, attr) {
        for (const key of ['mode', 'atime', 'mtime', 'ctime'])
          if (attr[key] != null) node[key] = attr[key];
        if (attr.size !== void 0) MEMFS.resizeFileStorage(node, attr.size);
      },
      lookup(parent, name) {
        if (!MEMFS.doesNotExistError) {
          MEMFS.doesNotExistError = new FS.ErrnoError(ENOENT);
          MEMFS.doesNotExistError.stack = '<generic error, no stack>';
        }
        throw MEMFS.doesNotExistError;
      },
      mknod(parent, name, mode, dev) {
        return MEMFS.createNode(parent, name, mode, dev);
      },
      rename(old_node, new_dir, new_name) {
        var new_node;
        try {
          new_node = FS.lookupNode(new_dir, new_name);
        } catch (e) {}
        if (new_node && FS.isDir(old_node.mode))
          for (var i in new_node.contents) throw new FS.ErrnoError(ENOTEMPTY);
        delete old_node.parent.contents[old_node.name];
        new_dir.contents[new_name] = old_node;
        old_node.name = new_name;
        new_dir.ctime = new_dir.mtime = old_node.parent.ctime = old_node.parent.mtime = Date.now();
      },
      unlink(parent, name) {
        delete parent.contents[name];
        parent.ctime = parent.mtime = Date.now();
      },
      rmdir(parent, name) {
        var node = FS.lookupNode(parent, name);
        for (var i in node.contents) throw new FS.ErrnoError(ENOTEMPTY);
        delete parent.contents[name];
        parent.ctime = parent.mtime = Date.now();
      },
      readdir(node) {
        return ['.', '..', ...Object.keys(node.contents)];
      },
      symlink(parent, newname, oldpath) {
        var node = MEMFS.createNode(parent, newname, S_IRWXUGO | S_IFLNK, 0);
        node.link = oldpath;
        return node;
      },
      readlink(node) {
        if (!FS.isLink(node.mode)) throw new FS.ErrnoError(EINVAL);
        return node.link;
      },
    },
    stream_ops: {
      read(stream, buffer, offset, length, position) {
        var contents = stream.node.contents;
        if (position >= stream.node.usedBytes) return 0;
        var size = Math.min(stream.node.usedBytes - position, length);
        buffer.set(contents.subarray(position, position + size), offset);
        return size;
      },
      write(stream, buffer, offset, length, position, canOwn) {
        if (buffer.buffer === HEAP8.buffer) canOwn = false;
        if (!length) return 0;
        var node = stream.node;
        node.mtime = node.ctime = Date.now();
        if (canOwn) {
          node.contents = buffer.subarray(offset, offset + length);
          node.usedBytes = length;
        } else if (!node.usedBytes && !position) {
          node.contents = buffer.slice(offset, offset + length);
          node.usedBytes = length;
        } else {
          MEMFS.expandFileStorage(node, position + length);
          node.contents.set(buffer.subarray(offset, offset + length), position);
          node.usedBytes = Math.max(node.usedBytes, position + length);
        }
        return length;
      },
      llseek(stream, offset, whence) {
        var position = offset;
        if (whence === SEEK_CUR) position += stream.position;
        else if (whence === SEEK_END)
          if (FS.isFile(stream.node.mode)) position += stream.node.usedBytes;
        if (position < 0) throw new FS.ErrnoError(EINVAL);
        return position;
      },
      mmap(stream, length, position, prot, flags) {
        if (!FS.isFile(stream.node.mode)) throw new FS.ErrnoError(ENODEV);
        var ptr;
        var allocated;
        var contents = stream.node.contents;
        if (!(flags & MAP_PRIVATE) && contents.buffer === HEAP8.buffer) {
          allocated = false;
          ptr = contents.byteOffset;
        } else {
          allocated = true;
          ptr = mmapAlloc(length);
          if (!ptr) throw new FS.ErrnoError(ENOMEM);
          if (contents) {
            if (position > 0 || position + length < contents.length)
              if (contents.subarray) contents = contents.subarray(position, position + length);
              else contents = contents.slice(position, position + length);
            HEAP8.set(contents, ptr >>> 0);
          }
        }
        return { ptr, allocated };
      },
      msync(stream, buffer, offset, length, mmapFlags) {
        MEMFS.stream_ops.write(stream, buffer, 0, length, offset, false);
        return 0;
      },
    },
  };
  const NAME_MAX = 255;
  const O_ACCMODE = 2097155;
  const O_DIRECTORY = 65536;
  const O_EXCL = 128;
  const O_NOFOLLOW = 131072;
  const POLLNVAL = 32;
  const PROT_WRITE = 2;
  const SEEK_SET = 0;
  const SYMLOOP_MAX = 40;
  const S_IALLUGO = 4095;
  const S_IFBLK = 24576;
  const S_IFCHR = 8192;
  const S_IFIFO = 4096;
  const S_IFMT = 61440;
  const S_IFREG = 32768;
  const S_IFSOCK = 49152;
  const S_ISVTX = 512;
  const B38400 = 15;
  const CREAD = 128;
  const CSIZE = 48;
  const ECHO = 8;
  const ECHOCTL = 512;
  const ECHOE = 16;
  const ECHOK = 32;
  const ECHOKE = 2048;
  const ENXIO = 60;
  var FS_stdin_getChar_buffer = [];
  var FS_stdin_getChar = () => {
    if (!FS_stdin_getChar_buffer.length) {
      if (true) return null;
      FS_stdin_getChar_buffer = intArrayFromString(null, true);
    }
    return FS_stdin_getChar_buffer.shift();
  };
  const ICANON = 2;
  const ICRNL = 256;
  const IEXTEN = 32768;
  const IMAXBEL = 8192;
  const ISIG = 1;
  const IUTF8 = 16384;
  const IXON = 1024;
  const ONLCR = 4;
  const OPOST = 1;
  var TTY = {
    ttys: [],
    init() {},
    shutdown() {},
    register(dev, ops) {
      TTY.ttys[dev] = { input: [], output: [], ops };
      FS.registerDevice(dev, TTY.stream_ops);
    },
    stream_ops: {
      open(stream) {
        var tty = TTY.ttys[stream.node.rdev];
        if (!tty) throw new FS.ErrnoError(ENODEV);
        stream.tty = tty;
        stream.seekable = false;
      },
      close(stream) {
        stream.tty.ops.fsync(stream.tty);
      },
      fsync(stream) {
        stream.tty.ops.fsync(stream.tty);
      },
      read(stream, buffer, offset, length, pos) {
        if (!stream.tty || !stream.tty.ops.get_char) throw new FS.ErrnoError(ENXIO);
        var bytesRead = 0;
        for (var i = 0; i < length; i++) {
          var result;
          try {
            result = stream.tty.ops.get_char(stream.tty);
          } catch (e) {
            throw new FS.ErrnoError(EIO);
          }
          if (result === void 0 && !bytesRead) throw new FS.ErrnoError(EAGAIN);
          if (result === null || result === void 0) break;
          bytesRead++;
          buffer[offset + i] = result;
          if (result === 10) break;
        }
        if (bytesRead) stream.node.atime = Date.now();
        return bytesRead;
      },
      write(stream, buffer, offset, length, pos) {
        if (!stream.tty || !stream.tty.ops.put_char) throw new FS.ErrnoError(ENXIO);
        try {
          for (var i = 0; i < length; i++) stream.tty.ops.put_char(stream.tty, buffer[offset + i]);
        } catch (e) {
          throw new FS.ErrnoError(EIO);
        }
        if (length) stream.node.mtime = stream.node.ctime = Date.now();
        return i;
      },
    },
    default_tty_ops: {
      get_char(tty) {
        return FS_stdin_getChar();
      },
      put_char(tty, val) {
        if (val === null || val === 10) {
          out(UTF8ArrayToString(tty.output));
          tty.output = [];
        } else if (val != 0) tty.output.push(val);
      },
      fsync(tty) {
        if (tty.output?.length > 0) {
          out(UTF8ArrayToString(tty.output));
          tty.output = [];
        }
      },
      ioctl_tcgets(tty) {
        return {
          c_iflag: ICRNL | IXON | IMAXBEL | IUTF8,
          c_oflag: OPOST | ONLCR,
          c_cflag: B38400 | CSIZE | CREAD,
          c_lflag: ISIG | ICANON | ECHO | ECHOE | ECHOK | ECHOCTL | ECHOKE | IEXTEN,
          c_cc: [
            3, 28, 127, 21, 4, 0, 1, 0, 17, 19, 26, 0, 18, 15, 23, 22, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
            0, 0, 0, 0, 0, 0,
          ],
        };
      },
      ioctl_tcsets(tty, optional_actions, data) {
        return 0;
      },
      ioctl_tiocgwinsz(tty) {
        return [24, 80];
      },
    },
    default_tty1_ops: {
      put_char(tty, val) {
        if (val === null || val === 10) {
          err(UTF8ArrayToString(tty.output));
          tty.output = [];
        } else if (val != 0) tty.output.push(val);
      },
      fsync(tty) {
        if (tty.output?.length > 0) {
          err(UTF8ArrayToString(tty.output));
          tty.output = [];
        }
      },
    },
  };
  var initRandomFill = () => (view) => (crypto.getRandomValues(view), 0);
  var randomFill = (view) => (randomFill = initRandomFill())(view);
  var FS = {
    root: null,
    mounts: [],
    devices: {},
    streams: [],
    nextInode: 1,
    nameTable: [],
    currentPath: '/',
    initialized: false,
    ignorePermissions: true,
    syncFSRequests: 0,
    ErrnoError: class {
      name = 'ErrnoError';
      constructor(errno) {
        this.errno = errno;
      }
    },
    FSStream: class {
      shared = {};
      get object() {
        return this.node;
      }
      set object(val) {
        this.node = val;
      }
      get isRead() {
        return (this.flags & O_ACCMODE) !== O_WRONLY;
      }
      get isWrite() {
        return (this.flags & O_ACCMODE) !== O_RDONLY;
      }
      get isAppend() {
        return this.flags & O_APPEND;
      }
      get flags() {
        return this.shared.flags;
      }
      set flags(val) {
        this.shared.flags = val;
      }
      get position() {
        return this.shared.position;
      }
      set position(val) {
        this.shared.position = val;
      }
    },
    FSNode: class {
      node_ops = {};
      stream_ops = {};
      readMode = S_IRUGO | S_IXUGO;
      writeMode = S_IWUGO;
      mounted = null;
      constructor(parent, name, mode, rdev) {
        if (!parent) parent = this;
        this.parent = parent;
        this.mount = parent.mount;
        this.id = FS.nextInode++;
        this.name = name;
        this.mode = mode;
        this.rdev = rdev;
        this.atime = this.mtime = this.ctime = Date.now();
      }
      get read() {
        return (this.mode & this.readMode) === this.readMode;
      }
      set read(val) {
        val ? (this.mode |= this.readMode) : (this.mode &= ~this.readMode);
      }
      get write() {
        return (this.mode & this.writeMode) === this.writeMode;
      }
      set write(val) {
        val ? (this.mode |= this.writeMode) : (this.mode &= ~this.writeMode);
      }
      get isFolder() {
        return FS.isDir(this.mode);
      }
      get isDevice() {
        return FS.isChrdev(this.mode);
      }
      addListener(cb, exclusive = false) {
        var entry = { cb, exclusive };
        var listeners = (this.listeners ??= new Set());
        listeners.add(entry);
        return { listeners, entry };
      }
      notifyListeners(flags) {
        if (!this.listeners) return;
        var excl;
        for (var entry of this.listeners)
          if (entry.exclusive) (excl ||= []).push(entry);
          else entry.cb(flags);
        if (excl) {
          var i = (this.exclTurn || 0) % excl.length;
          this.exclTurn = i + 1;
          excl[i].cb(flags);
        }
      }
    },
    lookupPath(path, opts = {}) {
      if (!path) throw new FS.ErrnoError(ENOENT);
      opts.follow_mount ??= true;
      if (!PATH.isAbs(path)) path = FS.cwd() + '/' + path;
      linkloop: for (var nlinks = 0; nlinks < SYMLOOP_MAX; nlinks++) {
        var parts = path.split('/').filter((p) => !!p);
        var current = FS.root;
        var current_path = '/';
        for (var i = 0; i < parts.length; i++) {
          var islast = i === parts.length - 1;
          if (islast && opts.parent) break;
          if (parts[i] === '.') continue;
          if (parts[i] === '..') {
            current_path = PATH.dirname(current_path);
            if (FS.isRoot(current)) {
              path = current_path + '/' + parts.slice(i + 1).join('/');
              nlinks--;
              continue linkloop;
            } else current = current.parent;
            continue;
          }
          current_path = PATH.join2(current_path, parts[i]);
          try {
            current = FS.lookupNode(current, parts[i]);
          } catch (e) {
            if (e?.errno === ENOENT && islast && opts.noent_okay) return { path: current_path };
            throw e;
          }
          if (FS.isMountpoint(current) && (!islast || opts.follow_mount))
            current = current.mounted.root;
          if (FS.isLink(current.mode) && (!islast || opts.follow)) {
            if (!current.node_ops.readlink) throw new FS.ErrnoError(ENOSYS);
            var link = current.node_ops.readlink(current);
            if (!PATH.isAbs(link)) link = PATH.dirname(current_path) + '/' + link;
            path = link + '/' + parts.slice(i + 1).join('/');
            continue linkloop;
          }
        }
        return { path: current_path, node: current };
      }
      throw new FS.ErrnoError(ELOOP);
    },
    getPath(node) {
      var path;
      while (true) {
        if (FS.isRoot(node)) {
          var mount = node.mount.mountpoint;
          if (!path) return mount;
          return mount[mount.length - 1] !== '/' ? `${mount}/${path}` : mount + path;
        }
        path = path ? `${node.name}/${path}` : node.name;
        node = node.parent;
      }
    },
    hashName(parentid, name) {
      var hash = 0;
      for (var i = 0; i < name.length; i++) hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
      return ((parentid + hash) >>> 0) % FS.nameTable.length;
    },
    hashAddNode(node) {
      var hash = FS.hashName(node.parent.id, node.name);
      node.name_next = FS.nameTable[hash];
      FS.nameTable[hash] = node;
    },
    hashRemoveNode(node) {
      var hash = FS.hashName(node.parent.id, node.name);
      if (FS.nameTable[hash] === node) FS.nameTable[hash] = node.name_next;
      else {
        var current = FS.nameTable[hash];
        while (current) {
          if (current.name_next === node) {
            current.name_next = node.name_next;
            break;
          }
          current = current.name_next;
        }
      }
    },
    lookupNode(parent, name) {
      var errCode = FS.mayLookup(parent);
      if (errCode) throw new FS.ErrnoError(errCode);
      var hash = FS.hashName(parent.id, name);
      for (var node = FS.nameTable[hash]; node; node = node.name_next) {
        var nodeName = node.name;
        if (node.parent.id === parent.id && nodeName === name) return node;
      }
      return FS.lookup(parent, name);
    },
    createNode(parent, name, mode, rdev) {
      var node = new FS.FSNode(parent, name, mode, rdev);
      FS.hashAddNode(node);
      return node;
    },
    destroyNode(node) {
      FS.hashRemoveNode(node);
    },
    isRoot(node) {
      return node === node.parent;
    },
    isMountpoint(node) {
      return !!node.mounted;
    },
    isFile(mode) {
      return (mode & S_IFMT) === S_IFREG;
    },
    isDir(mode) {
      return (mode & S_IFMT) === S_IFDIR;
    },
    isLink(mode) {
      return (mode & S_IFMT) === S_IFLNK;
    },
    isChrdev(mode) {
      return (mode & S_IFMT) === S_IFCHR;
    },
    isBlkdev(mode) {
      return (mode & S_IFMT) === S_IFBLK;
    },
    isFIFO(mode) {
      return (mode & S_IFMT) === S_IFIFO;
    },
    isSocket(mode) {
      return (mode & S_IFSOCK) === S_IFSOCK;
    },
    flagsToPermissionString(flag) {
      var perms = ['r', 'w', 'rw'][flag & 3];
      if (flag & O_TRUNC) perms += 'w';
      return perms;
    },
    nodePermissions(node, perms) {
      if (FS.ignorePermissions) return 0;
      if (perms.includes('r') && !(node.mode & S_IRUGO)) return EACCES;
      if (perms.includes('w') && !(node.mode & S_IWUGO)) return EACCES;
      if (perms.includes('x') && !(node.mode & S_IXUGO)) return EACCES;
      return 0;
    },
    mayLookup(dir) {
      if (!FS.isDir(dir.mode)) return ENOTDIR;
      var errCode = FS.nodePermissions(dir, 'x');
      if (errCode) return errCode;
      if (!dir.node_ops.lookup) return EACCES;
      return 0;
    },
    mayCreate(dir, name) {
      if (!FS.isDir(dir.mode)) return ENOTDIR;
      try {
        FS.lookupNode(dir, name);
        return EEXIST;
      } catch (e) {}
      return FS.nodePermissions(dir, 'wx');
    },
    mayDelete(dir, name, isdir) {
      var node;
      try {
        node = FS.lookupNode(dir, name);
      } catch (e) {
        return e.errno;
      }
      var errCode = FS.nodePermissions(dir, 'wx');
      if (errCode) return errCode;
      if (isdir) {
        if (!FS.isDir(node.mode)) return ENOTDIR;
        if (FS.isRoot(node) || FS.getPath(node) === FS.cwd()) return EBUSY;
      } else if (FS.isDir(node.mode)) return EISDIR;
      return 0;
    },
    mayOpen(node, flags) {
      if (!node) return ENOENT;
      if (FS.isLink(node.mode)) return ELOOP;
      var mode = FS.flagsToPermissionString(flags);
      if (FS.isDir(node.mode)) if (mode !== 'r' || flags & (O_TRUNC | O_CREAT)) return EISDIR;
      return FS.nodePermissions(node, mode);
    },
    checkOpExists(op, err) {
      if (!op) throw new FS.ErrnoError(err);
      return op;
    },
    nextfd() {
      for (var fd = 0; fd <= FS_MAX_OPEN_FDS; fd++) if (!FS.streams[fd]) return fd;
      throw new FS.ErrnoError(EMFILE);
    },
    getStreamChecked(fd) {
      var stream = FS.getStream(fd);
      if (!stream) throw new FS.ErrnoError(EBADF);
      return stream;
    },
    getStream: (fd) => FS.streams[fd],
    createStream(stream, fd = -1) {
      stream = Object.assign(new FS.FSStream(), stream);
      if (fd == -1) fd = FS.nextfd();
      stream.fd = fd;
      FS.streams[fd] = stream;
      return stream;
    },
    closeStream(fd) {
      FS.streams[fd] = null;
    },
    dupStream(origStream, fd = -1) {
      var stream = FS.createStream(origStream, fd);
      stream.stream_ops?.dup?.(stream);
      return stream;
    },
    doSetAttr(stream, node, attr) {
      var setattr = stream?.stream_ops.setattr;
      var arg = setattr ? stream : node;
      setattr ??= node.node_ops.setattr;
      FS.checkOpExists(setattr, EPERM);
      try {
        setattr(arg, attr);
      } catch (e) {
        if (e instanceof RangeError) throw new FS.ErrnoError(EFBIG);
        throw e;
      }
    },
    chrdev_stream_ops: {
      open(stream) {
        var device = FS.getDevice(stream.node.rdev);
        stream.stream_ops = device.stream_ops;
        stream.stream_ops.open?.(stream);
      },
      llseek() {
        throw new FS.ErrnoError(ESPIPE);
      },
    },
    major: (dev) => dev >> 8,
    minor: (dev) => dev & 255,
    makedev: (ma, mi) => (ma << 8) | mi,
    registerDevice(dev, ops) {
      FS.devices[dev] = { stream_ops: ops };
    },
    getDevice: (dev) => FS.devices[dev],
    getMounts(mount) {
      var mounts = [];
      var check = [mount];
      while (check.length) {
        var m = check.pop();
        mounts.push(m);
        check.push(...m.mounts);
      }
      return mounts;
    },
    syncfs(populate, callback) {
      if (typeof populate === 'function') {
        callback = populate;
        populate = false;
      }
      FS.syncFSRequests++;
      if (FS.syncFSRequests > 1)
        err(
          `warning: ${FS.syncFSRequests} FS.syncfs operations in flight at once, probably just doing extra work`,
        );
      var mounts = FS.getMounts(FS.root.mount);
      var completed = 0;
      function doCallback(errCode) {
        FS.syncFSRequests--;
        return callback(errCode);
      }
      function done(errCode) {
        if (errCode) {
          if (!done.errored) {
            done.errored = true;
            return doCallback(errCode);
          }
          return;
        }
        if (++completed >= mounts.length) doCallback(null);
      }
      for (var mount of mounts)
        if (mount.type.syncfs) mount.type.syncfs(mount, populate, done);
        else done(null);
    },
    mount(type, opts, mountpoint) {
      var root = mountpoint === '/';
      var pseudo = !mountpoint;
      var node;
      if (root && FS.root) throw new FS.ErrnoError(EBUSY);
      else if (!root && !pseudo) {
        var lookup = FS.lookupPath(mountpoint, { follow_mount: false });
        mountpoint = lookup.path;
        node = lookup.node;
        if (FS.isMountpoint(node)) throw new FS.ErrnoError(EBUSY);
        if (!FS.isDir(node.mode)) throw new FS.ErrnoError(ENOTDIR);
      }
      var mount = { type, opts, mountpoint, mounts: [] };
      var mountRoot = type.mount(mount);
      mountRoot.mount = mount;
      mount.root = mountRoot;
      if (root) FS.root = mountRoot;
      else if (node) {
        node.mounted = mount;
        if (node.mount) node.mount.mounts.push(mount);
      }
      return mountRoot;
    },
    unmount(mountpoint) {
      var lookup = FS.lookupPath(mountpoint, { follow_mount: false });
      if (!FS.isMountpoint(lookup.node)) throw new FS.ErrnoError(EINVAL);
      var node = lookup.node;
      var mount = node.mounted;
      var mounts = FS.getMounts(mount);
      for (var [hash, current] of Object.entries(FS.nameTable))
        while (current) {
          var next = current.name_next;
          if (mounts.includes(current.mount)) FS.destroyNode(current);
          current = next;
        }
      node.mounted = null;
      var idx = node.mount.mounts.indexOf(mount);
      node.mount.mounts.splice(idx, 1);
    },
    lookup(parent, name) {
      return parent.node_ops.lookup(parent, name);
    },
    mknod(path, mode, dev) {
      var lookup = FS.lookupPath(path, { parent: true });
      var parent = lookup.node;
      var name = PATH.basename(path);
      if (!name) throw new FS.ErrnoError(EINVAL);
      if (name === '.' || name === '..') throw new FS.ErrnoError(EEXIST);
      var errCode = FS.mayCreate(parent, name);
      if (errCode) throw new FS.ErrnoError(errCode);
      if (!parent.node_ops.mknod) throw new FS.ErrnoError(EPERM);
      return parent.node_ops.mknod(parent, name, mode, dev);
    },
    statfs(path) {
      return FS.statfsNode(FS.lookupPath(path, { follow: true }).node);
    },
    statfsStream(stream) {
      return FS.statfsNode(stream.node);
    },
    statfsNode(node) {
      var rtn = {
        bsize: 4096,
        frsize: 4096,
        blocks: 1e6,
        bfree: 5e5,
        bavail: 5e5,
        files: FS.nextInode,
        ffree: FS.nextInode - 1,
        fsid: 42,
        flags: 2,
        namelen: NAME_MAX,
      };
      if (node.node_ops.statfs) Object.assign(rtn, node.node_ops.statfs(node.mount.opts.root));
      return rtn;
    },
    create(path, mode = S_IRUGO | S_IWUGO) {
      mode &= S_IALLUGO;
      mode |= S_IFREG;
      return FS.mknod(path, mode, 0);
    },
    mkdir(path, mode = S_IRWXUGO) {
      mode &= S_IRWXUGO | S_ISVTX;
      mode |= S_IFDIR;
      return FS.mknod(path, mode, 0);
    },
    mkdirTree(path, mode = S_IRWXUGO) {
      var dirs = path.split('/');
      var d = '';
      for (var dir of dirs) {
        if (!dir) continue;
        if (d || PATH.isAbs(path)) d += '/';
        d += dir;
        try {
          FS.mkdir(d, mode);
        } catch (e) {
          if (e.errno != EEXIST) throw e;
        }
      }
    },
    mkdev(path, mode, dev) {
      if (typeof dev === 'undefined') {
        dev = mode;
        mode = S_IRUGO | S_IWUGO;
      }
      mode |= S_IFCHR;
      return FS.mknod(path, mode, dev);
    },
    symlink(oldpath, newpath) {
      if (!PATH_FS.resolve(oldpath)) throw new FS.ErrnoError(ENOENT);
      var lookup = FS.lookupPath(newpath, { parent: true });
      var parent = lookup.node;
      if (!parent) throw new FS.ErrnoError(ENOENT);
      var newname = PATH.basename(newpath);
      var errCode = FS.mayCreate(parent, newname);
      if (errCode) throw new FS.ErrnoError(errCode);
      if (!parent.node_ops.symlink) throw new FS.ErrnoError(EPERM);
      return parent.node_ops.symlink(parent, newname, oldpath);
    },
    link(oldpath, newpath, flags) {
      var lookup = FS.lookupPath(newpath, { parent: true });
      var parent = lookup.node;
      if (!parent) throw new FS.ErrnoError(ENOENT);
      var newname = PATH.basename(newpath);
      var errCode = FS.mayCreate(parent, newname);
      if (errCode) throw new FS.ErrnoError(errCode);
      if (!parent.node_ops.link) throw new FS.ErrnoError(EMLINK);
      return parent.node_ops.link(parent, newname, oldpath, flags);
    },
    rename(old_path, new_path) {
      var old_dirname = PATH.dirname(old_path);
      var new_dirname = PATH.dirname(new_path);
      var old_name = PATH.basename(old_path);
      var new_name = PATH.basename(new_path);
      var lookup, old_dir, new_dir;
      lookup = FS.lookupPath(old_path, { parent: true });
      old_dir = lookup.node;
      lookup = FS.lookupPath(new_path, { parent: true });
      new_dir = lookup.node;
      if (!old_dir || !new_dir) throw new FS.ErrnoError(ENOENT);
      if (old_dir.mount !== new_dir.mount) throw new FS.ErrnoError(EXDEV);
      var old_node = FS.lookupNode(old_dir, old_name);
      var relative = PATH_FS.relative(old_path, new_dirname);
      if (relative.charAt(0) !== '.') throw new FS.ErrnoError(EINVAL);
      relative = PATH_FS.relative(new_path, old_dirname);
      if (relative.charAt(0) !== '.') throw new FS.ErrnoError(ENOTEMPTY);
      var new_node;
      try {
        new_node = FS.lookupNode(new_dir, new_name);
      } catch (e) {}
      if (old_node === new_node) return;
      var isdir = FS.isDir(old_node.mode);
      var errCode = FS.mayDelete(old_dir, old_name, isdir);
      if (errCode) throw new FS.ErrnoError(errCode);
      errCode = new_node ? FS.mayDelete(new_dir, new_name, isdir) : FS.mayCreate(new_dir, new_name);
      if (errCode) throw new FS.ErrnoError(errCode);
      if (!old_dir.node_ops.rename) throw new FS.ErrnoError(EPERM);
      if (FS.isMountpoint(old_node) || (new_node && FS.isMountpoint(new_node)))
        throw new FS.ErrnoError(EBUSY);
      if (new_dir !== old_dir) {
        errCode = FS.nodePermissions(old_dir, 'w');
        if (errCode) throw new FS.ErrnoError(errCode);
      }
      FS.hashRemoveNode(old_node);
      try {
        old_dir.node_ops.rename(old_node, new_dir, new_name);
        if (new_node) FS.hashRemoveNode(new_node);
        old_node.parent = new_dir;
      } catch (e) {
        throw e;
      } finally {
        FS.hashAddNode(old_node);
      }
    },
    rmdir(path) {
      var lookup = FS.lookupPath(path, { parent: true });
      var parent = lookup.node;
      var name = PATH.basename(path);
      var node = FS.lookupNode(parent, name);
      var errCode = FS.mayDelete(parent, name, true);
      if (errCode) throw new FS.ErrnoError(errCode);
      if (!parent.node_ops.rmdir) throw new FS.ErrnoError(EPERM);
      if (FS.isMountpoint(node)) throw new FS.ErrnoError(EBUSY);
      parent.node_ops.rmdir(parent, name);
      FS.destroyNode(node);
    },
    readdir(path) {
      var lookup = FS.lookupPath(path, { follow: true });
      var node = lookup.node;
      var readdir = FS.checkOpExists(node.node_ops.readdir, ENOTDIR);
      return readdir(node);
    },
    unlink(path) {
      var lookup = FS.lookupPath(path, { parent: true });
      var parent = lookup.node;
      if (!parent) throw new FS.ErrnoError(ENOENT);
      var name = PATH.basename(path);
      var node = FS.lookupNode(parent, name);
      var errCode = FS.mayDelete(parent, name, false);
      if (errCode) throw new FS.ErrnoError(errCode);
      if (!parent.node_ops.unlink) throw new FS.ErrnoError(EPERM);
      if (FS.isMountpoint(node)) throw new FS.ErrnoError(EBUSY);
      parent.node_ops.unlink(parent, name);
      FS.destroyNode(node);
    },
    readlink(path) {
      var lookup = FS.lookupPath(path);
      var link = lookup.node;
      if (!link) throw new FS.ErrnoError(ENOENT);
      if (!link.node_ops.readlink) throw new FS.ErrnoError(EINVAL);
      return link.node_ops.readlink(link);
    },
    stat(path, dontFollow = false) {
      var lookup = FS.lookupPath(path, { follow: !dontFollow });
      var node = lookup.node;
      var getattr = FS.checkOpExists(node.node_ops.getattr, EPERM);
      return getattr(node);
    },
    fstat(fd) {
      var stream = FS.getStreamChecked(fd);
      var node = stream.node;
      var getattr = stream.stream_ops.getattr;
      var arg = getattr ? stream : node;
      getattr ??= node.node_ops.getattr;
      FS.checkOpExists(getattr, EPERM);
      return getattr(arg);
    },
    lstat(path) {
      return FS.stat(path, true);
    },
    doChmod(stream, node, mode, dontFollow = false) {
      FS.doSetAttr(stream, node, {
        mode: (mode & S_IALLUGO) | (node.mode & ~S_IALLUGO),
        ctime: Date.now(),
        dontFollow,
      });
    },
    chmod(path, mode, dontFollow = false) {
      var node;
      if (typeof path === 'string') {
        var lookup = FS.lookupPath(path, { follow: !dontFollow });
        node = lookup.node;
      } else node = path;
      FS.doChmod(null, node, mode, dontFollow);
    },
    lchmod(path, mode) {
      FS.chmod(path, mode, true);
    },
    fchmod(fd, mode) {
      var stream = FS.getStreamChecked(fd);
      FS.doChmod(stream, stream.node, mode, false);
    },
    doChown(stream, node, dontFollow = false) {
      FS.doSetAttr(stream, node, { timestamp: Date.now(), dontFollow });
    },
    chown(path, uid, gid, dontFollow = false) {
      var node;
      if (typeof path === 'string') {
        var lookup = FS.lookupPath(path, { follow: !dontFollow });
        node = lookup.node;
      } else node = path;
      FS.doChown(null, node, dontFollow);
    },
    lchown(path, uid, gid) {
      FS.chown(path, uid, gid, true);
    },
    fchown(fd, uid, gid) {
      var stream = FS.getStreamChecked(fd);
      FS.doChown(stream, stream.node, false);
    },
    doTruncate(stream, node, len) {
      if (FS.isDir(node.mode)) throw new FS.ErrnoError(EISDIR);
      if (!FS.isFile(node.mode)) throw new FS.ErrnoError(EINVAL);
      var errCode = FS.nodePermissions(node, 'w');
      if (errCode) throw new FS.ErrnoError(errCode);
      FS.doSetAttr(stream, node, { size: len, timestamp: Date.now() });
    },
    truncate(path, len) {
      if (len < 0) throw new FS.ErrnoError(EINVAL);
      var node;
      if (typeof path === 'string') {
        var lookup = FS.lookupPath(path, { follow: true });
        node = lookup.node;
      } else node = path;
      FS.doTruncate(null, node, len);
    },
    ftruncate(fd, len) {
      var stream = FS.getStreamChecked(fd);
      if (len < 0 || (stream.flags & O_ACCMODE) === O_RDONLY) throw new FS.ErrnoError(EINVAL);
      FS.doTruncate(stream, stream.node, len);
    },
    utime(path, atime, mtime, dontFollow = false) {
      var lookup = FS.lookupPath(path, { follow: !dontFollow });
      FS.doSetAttr(null, lookup.node, { atime, mtime, dontFollow });
    },
    open(path, flags, mode = S_IRUGO | S_IWUGO) {
      if (path === '') throw new FS.ErrnoError(ENOENT);
      flags = FS_modeStringToFlags(flags);
      if (flags & O_CREAT) mode = (mode & S_IALLUGO) | S_IFREG;
      else mode = 0;
      var node;
      var isDirPath;
      if (typeof path === 'object') node = path;
      else {
        isDirPath = path.endsWith('/');
        ({ node, path } = FS.lookupPath(path, { follow: !(flags & O_NOFOLLOW), noent_okay: true }));
      }
      var created = false;
      if (flags & O_CREAT)
        if (node) {
          if (flags & O_EXCL) throw new FS.ErrnoError(EEXIST);
        } else if (isDirPath) throw new FS.ErrnoError(EISDIR);
        else {
          node = FS.mknod(path, mode | S_IRWXUGO, 0);
          created = true;
        }
      if (!node) throw new FS.ErrnoError(ENOENT);
      if (FS.isChrdev(node.mode)) flags &= ~O_TRUNC;
      if (flags & O_DIRECTORY && !FS.isDir(node.mode)) throw new FS.ErrnoError(ENOTDIR);
      if (!created) {
        var errCode = FS.mayOpen(node, flags);
        if (errCode) throw new FS.ErrnoError(errCode);
      }
      if (flags & O_TRUNC && !created) FS.truncate(node, 0);
      flags &= ~(O_EXCL | O_TRUNC | O_NOFOLLOW);
      var stream = FS.createStream({
        node,
        path: FS.getPath(node),
        flags,
        seekable: true,
        position: 0,
        stream_ops: node.stream_ops,
        ungotten: [],
        error: false,
      });
      if (stream.stream_ops.open) stream.stream_ops.open(stream);
      if (created) FS.chmod(node, mode & S_IRWXUGO);
      return stream;
    },
    close(stream) {
      if (FS.isClosed(stream)) throw new FS.ErrnoError(EBADF);
      if (stream.getdents) stream.getdents = null;
      stream.node?.notifyListeners(POLLNVAL);
      try {
        if (stream.stream_ops.close) stream.stream_ops.close(stream);
      } catch (e) {
        throw e;
      } finally {
        FS.closeStream(stream.fd);
      }
      stream.fd = null;
    },
    isClosed(stream) {
      return stream.fd === null;
    },
    llseek(stream, offset, whence) {
      if (FS.isClosed(stream)) throw new FS.ErrnoError(EBADF);
      if (!stream.seekable || !stream.stream_ops.llseek) throw new FS.ErrnoError(ESPIPE);
      if (whence != SEEK_SET && whence != SEEK_CUR && whence != SEEK_END)
        throw new FS.ErrnoError(EINVAL);
      stream.position = stream.stream_ops.llseek(stream, offset, whence);
      stream.ungotten = [];
      return stream.position;
    },
    read(stream, buffer, offset, length, position) {
      if (length < 0 || position < 0) throw new FS.ErrnoError(EINVAL);
      if (FS.isClosed(stream)) throw new FS.ErrnoError(EBADF);
      if ((stream.flags & O_ACCMODE) === O_WRONLY) throw new FS.ErrnoError(EBADF);
      if (FS.isDir(stream.node.mode)) throw new FS.ErrnoError(EISDIR);
      if (!stream.stream_ops.read) throw new FS.ErrnoError(EINVAL);
      var seeking = typeof position !== 'undefined';
      if (!seeking) position = stream.position;
      else if (!stream.seekable) throw new FS.ErrnoError(ESPIPE);
      var bytesRead = stream.stream_ops.read(stream, buffer, offset, length, position);
      if (!seeking) stream.position += bytesRead;
      return bytesRead;
    },
    write(stream, buffer, offset, length, position, canOwn) {
      if (length < 0 || position < 0) throw new FS.ErrnoError(EINVAL);
      if (FS.isClosed(stream)) throw new FS.ErrnoError(EBADF);
      if ((stream.flags & O_ACCMODE) === O_RDONLY) throw new FS.ErrnoError(EBADF);
      if (FS.isDir(stream.node.mode)) throw new FS.ErrnoError(EISDIR);
      if (!stream.stream_ops.write) throw new FS.ErrnoError(EINVAL);
      if (stream.seekable && stream.flags & O_APPEND) FS.llseek(stream, 0, SEEK_END);
      var seeking = typeof position !== 'undefined';
      if (!seeking) position = stream.position;
      else if (!stream.seekable) throw new FS.ErrnoError(ESPIPE);
      var bytesWritten = stream.stream_ops.write(stream, buffer, offset, length, position, canOwn);
      if (!seeking) stream.position += bytesWritten;
      return bytesWritten;
    },
    mmap(stream, length, position, prot, flags) {
      if (prot & PROT_WRITE && !(flags & MAP_PRIVATE) && (stream.flags & O_ACCMODE) !== O_RDWR)
        throw new FS.ErrnoError(EACCES);
      if ((stream.flags & O_ACCMODE) === O_WRONLY) throw new FS.ErrnoError(EACCES);
      if (!stream.stream_ops.mmap) throw new FS.ErrnoError(ENODEV);
      if (!length) throw new FS.ErrnoError(EINVAL);
      return stream.stream_ops.mmap(stream, length, position, prot, flags);
    },
    msync(stream, buffer, offset, length, mmapFlags) {
      if (!stream.stream_ops.msync) return 0;
      return stream.stream_ops.msync(stream, buffer, offset, length, mmapFlags);
    },
    ioctl(stream, cmd, arg) {
      if (!stream.stream_ops.ioctl) throw new FS.ErrnoError(ENOTTY);
      return stream.stream_ops.ioctl(stream, cmd, arg);
    },
    readFile(path, opts = {}) {
      opts.flags ??= O_RDONLY;
      opts.encoding ??= 'binary';
      if (opts.encoding !== 'utf8' && opts.encoding !== 'binary')
        abort(`Invalid encoding type "${opts.encoding}"`);
      var stream = FS.open(path, opts.flags);
      var stat = FS.stat(path);
      var length = stat.size;
      var buf = new Uint8Array(length);
      FS.read(stream, buf, 0, length, 0);
      if (opts.encoding === 'utf8') buf = UTF8ArrayToString(buf);
      FS.close(stream);
      return buf;
    },
    writeFile(path, data, opts = {}) {
      opts.flags ??= O_TRUNC | O_CREAT | O_WRONLY;
      var stream = FS.open(path, opts.flags, opts.mode);
      data = FS_fileDataToTypedArray(data);
      FS.write(stream, data, 0, data.byteLength, void 0, opts.canOwn);
      FS.close(stream);
    },
    cwd: () => FS.currentPath,
    chdir(path) {
      var lookup = FS.lookupPath(path, { follow: true });
      if (lookup.node === null) throw new FS.ErrnoError(ENOENT);
      if (!FS.isDir(lookup.node.mode)) throw new FS.ErrnoError(ENOTDIR);
      var errCode = FS.nodePermissions(lookup.node, 'x');
      if (errCode) throw new FS.ErrnoError(errCode);
      FS.currentPath = lookup.path;
    },
    createDefaultDirectories() {
      FS.mkdir('/tmp');
      FS.mkdir('/home');
      FS.mkdir('/home/web_user');
    },
    createDefaultDevices() {
      FS.mkdir('/dev');
      FS.registerDevice(FS.makedev(1, 3), {
        read: () => 0,
        write: (stream, buffer, offset, length) => length,
        llseek: () => 0,
      });
      FS.mkdev('/dev/null', FS.makedev(1, 3));
      TTY.register(FS.makedev(5, 0), TTY.default_tty_ops);
      TTY.register(FS.makedev(6, 0), TTY.default_tty1_ops);
      FS.mkdev('/dev/tty', FS.makedev(5, 0));
      FS.mkdev('/dev/tty1', FS.makedev(6, 0));
      var randomBuffer = new Uint8Array(1024),
        randomLeft = 0;
      var randomByte = () => {
        if (!randomLeft) {
          randomFill(randomBuffer);
          randomLeft = randomBuffer.byteLength;
        }
        return randomBuffer[--randomLeft];
      };
      FS.createDevice('/dev', 'random', randomByte);
      FS.createDevice('/dev', 'urandom', randomByte);
      FS.mkdir('/dev/shm');
      FS.mkdir('/dev/shm/tmp');
    },
    createSpecialDirectories() {
      FS.mkdir('/proc');
      var proc_self = FS.mkdir('/proc/self');
      FS.mkdir('/proc/self/fd');
      FS.mount(
        {
          mount() {
            var node = FS.createNode(proc_self, 'fd', S_IFDIR | S_IRWXUGO, S_IXUGO);
            node.stream_ops = { llseek: MEMFS.stream_ops.llseek };
            node.node_ops = {
              lookup(parent, name) {
                var fd = +name;
                var stream = FS.getStreamChecked(fd);
                var ret = {
                  parent: null,
                  mount: { mountpoint: 'fake' },
                  node_ops: { readlink: () => stream.path },
                  id: fd + 1,
                };
                ret.parent = ret;
                return ret;
              },
              readdir() {
                return Array.from(FS.streams.entries())
                  .filter(([k, v]) => v)
                  .map(([k, v]) => k.toString());
              },
            };
            return node;
          },
        },
        {},
        '/proc/self/fd',
      );
    },
    createStandardStreams(input, output, error) {
      if (input) FS.createDevice('/dev', 'stdin', input);
      else FS.symlink('/dev/tty', '/dev/stdin');
      if (output) FS.createDevice('/dev', 'stdout', null, output);
      else FS.symlink('/dev/tty', '/dev/stdout');
      if (error) FS.createDevice('/dev', 'stderr', null, error);
      else FS.symlink('/dev/tty1', '/dev/stderr');
      FS.open('/dev/stdin', O_RDONLY);
      FS.open('/dev/stdout', O_WRONLY);
      FS.open('/dev/stderr', O_WRONLY);
    },
    staticInit() {
      FS.nameTable.length = 4096;
      FS.mount(MEMFS, {}, '/');
      FS.createDefaultDirectories();
      FS.createDefaultDevices();
      FS.createSpecialDirectories();
    },
    init(input, output, error) {
      FS.initialized = true;
      input ??= Module['stdin'];
      output ??= Module['stdout'];
      error ??= Module['stderr'];
      FS.createStandardStreams(input, output, error);
    },
    quit() {
      FS.initialized = false;
      _fflush(0);
      for (var stream of FS.streams) if (stream) FS.close(stream);
    },
    analyzePath(path, dontResolveLastLink = false) {
      try {
        var lookup = FS.lookupPath(path, { follow: !dontResolveLastLink });
        path = lookup.path;
      } catch (e) {}
      var ret = {
        isRoot: false,
        exists: false,
        error: 0,
        name: null,
        path: null,
        object: null,
        parentExists: false,
        parentPath: null,
        parentObject: null,
      };
      try {
        lookup = FS.lookupPath(path, { parent: true });
        ret.parentExists = true;
        ret.parentPath = lookup.path;
        ret.parentObject = lookup.node;
        ret.name = PATH.basename(path);
        lookup = FS.lookupPath(path, { follow: !dontResolveLastLink });
        ret.exists = true;
        ret.path = lookup.path;
        ret.object = lookup.node;
        ret.name = lookup.node.name;
        ret.isRoot = lookup.path === '/';
      } catch (e) {
        ret.error = e.errno;
      }
      return ret;
    },
    createPath(parent, path, canRead, canWrite) {
      parent = typeof parent === 'string' ? parent : FS.getPath(parent);
      var parts = path.split('/').reverse();
      while (parts.length) {
        var part = parts.pop();
        if (!part) continue;
        var current = PATH.join2(parent, part);
        try {
          FS.mkdir(current);
        } catch (e) {
          if (e.errno != EEXIST) throw e;
        }
        parent = current;
      }
      return current;
    },
    createFile(parent, name, properties, canRead, canWrite) {
      var path = PATH.join2(typeof parent === 'string' ? parent : FS.getPath(parent), name);
      var mode = FS_getMode(canRead, canWrite);
      return FS.create(path, mode);
    },
    createDataFile(parent, name, data, canRead, canWrite, canOwn) {
      var path = name;
      if (parent) {
        parent = typeof parent === 'string' ? parent : FS.getPath(parent);
        path = name ? PATH.join2(parent, name) : parent;
      }
      var mode = FS_getMode(canRead, canWrite);
      var node = FS.create(path, mode);
      if (data) {
        data = FS_fileDataToTypedArray(data);
        FS.chmod(node, mode | S_IWUGO);
        var stream = FS.open(node, O_TRUNC | O_CREAT | O_WRONLY);
        FS.write(stream, data, 0, data.length, 0, canOwn);
        FS.close(stream);
        FS.chmod(node, mode);
      }
    },
    createDevice(parent, name, input, output) {
      var path = PATH.join2(typeof parent === 'string' ? parent : FS.getPath(parent), name);
      var mode = FS_getMode(!!input, !!output);
      FS.createDevice.major ??= 64;
      var dev = FS.makedev(FS.createDevice.major++, 0);
      FS.registerDevice(dev, {
        open(stream) {
          stream.seekable = false;
        },
        close(stream) {
          if (output?.buffer?.length) output(10);
        },
        read(stream, buffer, offset, length, pos) {
          var bytesRead = 0;
          for (var i = 0; i < length; i++) {
            var result;
            try {
              result = input();
            } catch (e) {
              throw new FS.ErrnoError(EIO);
            }
            if (result === void 0 && !bytesRead) throw new FS.ErrnoError(EAGAIN);
            if (result === null || result === void 0) break;
            bytesRead++;
            buffer[offset + i] = result;
          }
          if (bytesRead) stream.node.atime = Date.now();
          return bytesRead;
        },
        write(stream, buffer, offset, length, pos) {
          for (var i = 0; i < length; i++)
            try {
              output(buffer[offset + i]);
            } catch (e) {
              throw new FS.ErrnoError(EIO);
            }
          if (length) stream.node.mtime = stream.node.ctime = Date.now();
          return i;
        },
      });
      return FS.mkdev(path, mode, dev);
    },
    forceLoadFile(obj) {
      if (obj.isDevice || obj.isFolder || obj.link || obj.contents) return true;
      if (globalThis.XMLHttpRequest)
        abort(
          'Lazy loading should have been performed (contents set) in createLazyFile, but it was not. Lazy loading only works in web workers. Use --embed-file or --preload-file in emcc on the main thread.',
        );
      else
        try {
          obj.contents = readBinary(obj.url);
        } catch (e) {
          throw new FS.ErrnoError(EIO);
        }
    },
    createLazyFile(parent, name, url, canRead, canWrite) {
      class LazyUint8Array {
        lengthKnown = false;
        chunks = [];
        get(idx) {
          if (idx > this.length - 1 || idx < 0) return;
          var chunkOffset = idx % this.chunkSize;
          var chunkNum = (idx / this.chunkSize) | 0;
          return this.getter(chunkNum)[chunkOffset];
        }
        setDataGetter(getter) {
          this.getter = getter;
        }
        cacheLength() {
          var xhr = new XMLHttpRequest();
          xhr.open('HEAD', url, false);
          xhr.send(null);
          if (!((xhr.status >= 200 && xhr.status < 300) || xhr.status === 304))
            abort(`Couldn't load ${url}. Status: ${xhr.status}`);
          var datalength = Number(xhr.getResponseHeader('Content-length'));
          var header;
          var hasByteServing =
            (header = xhr.getResponseHeader('Accept-Ranges')) && header === 'bytes';
          var usesGzip = (header = xhr.getResponseHeader('Content-Encoding')) && header === 'gzip';
          var chunkSize = 1048576;
          if (!hasByteServing) chunkSize = datalength;
          var doXHR = (from, to) => {
            if (from > to) abort(`invalid range (${from}, ${to}) or no bytes requested!`);
            if (to > datalength - 1) abort(`only ${datalength} bytes available! programmer error!`);
            var xhr = new XMLHttpRequest();
            xhr.open('GET', url, false);
            if (datalength !== chunkSize) xhr.setRequestHeader('Range', `bytes=${from}-${to}`);
            xhr.responseType = 'arraybuffer';
            if (xhr.overrideMimeType) xhr.overrideMimeType('text/plain; charset=x-user-defined');
            xhr.send(null);
            if (!((xhr.status >= 200 && xhr.status < 300) || xhr.status === 304))
              abort(`Couldn't load ${url}. Status: ${xhr.status}`);
            if (xhr.response !== void 0) return new Uint8Array(xhr.response || []);
            return intArrayFromString(xhr.responseText ?? '', true);
          };
          var lazyArray = this;
          lazyArray.setDataGetter((chunkNum) => {
            var start = chunkNum * chunkSize;
            var end = (chunkNum + 1) * chunkSize - 1;
            end = Math.min(end, datalength - 1);
            if (typeof lazyArray.chunks[chunkNum] === 'undefined')
              lazyArray.chunks[chunkNum] = doXHR(start, end);
            if (typeof lazyArray.chunks[chunkNum] === 'undefined') abort('doXHR failed!');
            return lazyArray.chunks[chunkNum];
          });
          if (usesGzip || !datalength) {
            chunkSize = datalength = 1;
            datalength = this.getter(0).length;
            chunkSize = datalength;
            out('LazyFiles on gzip forces download of the whole file when length is accessed');
          }
          this._length = datalength;
          this._chunkSize = chunkSize;
          this.lengthKnown = true;
        }
        get length() {
          if (!this.lengthKnown) this.cacheLength();
          return this._length;
        }
        get chunkSize() {
          if (!this.lengthKnown) this.cacheLength();
          return this._chunkSize;
        }
      }
      if (globalThis.XMLHttpRequest) {
        if (!ENVIRONMENT_IS_WORKER)
          abort(
            'Cannot do synchronous binary XHRs outside webworkers in modern browsers. Use --embed-file or --preload-file in emcc',
          );
        var lazyArray = new LazyUint8Array();
        var properties = { isDevice: false, contents: lazyArray };
      } else properties = { isDevice: false, url };
      var node = FS.createFile(parent, name, properties, canRead, canWrite);
      if (properties.contents) node.contents = properties.contents;
      else if (properties.url) {
        node.contents = null;
        node.url = properties.url;
      }
      Object.defineProperties(node, {
        usedBytes: {
          get: function () {
            return this.contents.length;
          },
        },
      });
      var stream_ops = {};
      for (const [key, fn] of Object.entries(node.stream_ops))
        stream_ops[key] = (...args) => {
          FS.forceLoadFile(node);
          return fn(...args);
        };
      function writeChunks(stream, buffer, offset, length, position) {
        var contents = stream.node.contents;
        if (position >= contents.length) return 0;
        var size = Math.min(contents.length - position, length);
        if (contents.slice)
          for (var i = 0; i < size; i++) buffer[offset + i] = contents[position + i];
        else for (i = 0; i < size; i++) buffer[offset + i] = contents.get(position + i);
        return size;
      }
      stream_ops.read = (stream, buffer, offset, length, position) => {
        FS.forceLoadFile(node);
        return writeChunks(stream, buffer, offset, length, position);
      };
      stream_ops.mmap = (stream, length, position) => {
        FS.forceLoadFile(node);
        var ptr = mmapAlloc(length);
        if (!ptr) throw new FS.ErrnoError(ENOMEM);
        writeChunks(stream, HEAP8, ptr, length, position);
        return { ptr, allocated: true };
      };
      node.stream_ops = stream_ops;
      return node;
    },
  };
  const RTLD_DEFAULT = 0;
  var newDSO = (name, handle, syms) => {
    var dso = { refcount: 1 / 0, name, exports: syms, global: true };
    LDSO.loadedLibsByName[name] = dso;
    if (handle != void 0) LDSO.loadedLibsByHandle[handle] = dso;
    return dso;
  };
  var LDSO = {
    loadedLibsByName: {},
    loadedLibsByHandle: {},
    init() {
      newDSO('__main__', RTLD_DEFAULT, wasmImports);
    },
  };
  var UTF8ToString_cache = {};
  var UTF8ToString = (ptr, maxBytesToRead, ignoreNul) => {
    ptr >>>= 0;
    var useCache = maxBytesToRead == null && ptr >= 1024 && ptr < 26048;
    if (useCache) {
      var rtn = UTF8ToString_cache[ptr];
      if (rtn != null) return rtn;
    }
    rtn = ptr ? UTF8ArrayToString(HEAPU8, ptr, maxBytesToRead, ignoreNul) : '';
    if (useCache) UTF8ToString_cache[ptr] = rtn;
    return rtn;
  };
  var replaceORIGIN = (parentLibName, rpath) => {
    if (rpath.startsWith('$ORIGIN')) {
      var origin = PATH.dirname(parentLibName);
      return rpath.replace('$ORIGIN', origin);
    }
    return rpath;
  };
  var stackAlloc = (sz) => __emscripten_stack_alloc(sz);
  var stringToUTF8 = (str, outPtr, maxBytesToWrite) =>
    stringToUTF8Array(str, HEAPU8, outPtr, maxBytesToWrite);
  var stringToUTF8OnStack = (str) => {
    var size = lengthBytesUTF8(str) + 1;
    var ret = stackAlloc(size);
    stringToUTF8(str, ret, size);
    return ret;
  };
  var stackRestore = (val) => __emscripten_stack_restore(val);
  var stackSave = () => _emscripten_stack_get_current();
  var withStackSave = (f) => {
    var stack = stackSave();
    var ret = f();
    stackRestore(stack);
    return ret;
  };
  var findLibraryFS = (libName, rpath) => {
    if (!runtimeInitialized) return;
    if (PATH.isAbs(libName))
      try {
        FS.lookupPath(libName);
        return libName;
      } catch (e) {
        return;
      }
    var rpathResolved = (rpath?.paths || []).map((p) => replaceORIGIN(rpath?.parentLibPath, p));
    return withStackSave(() => {
      const bufSize = 2 * NAME_MAX + 2;
      var buf = stackAlloc(bufSize);
      var rpathC = stringToUTF8OnStack(rpathResolved.join(':'));
      var libNameC = stringToUTF8OnStack(libName);
      var resLibNameC = __emscripten_find_dylib(buf, rpathC, libNameC, bufSize);
      return resLibNameC ? UTF8ToString(resLibNameC) : void 0;
    });
  };
  var addEmAsm = (addr, body) => {
    var args = [];
    for (var arity = 0; ; arity++) {
      var argName = '$' + arity;
      if (!body.includes(argName)) break;
      args.push(argName);
    }
    args = args.join();
    var func = `(${args}) => { ${body} };`;
    ASM_CONSTS[addr] = eval(func);
  };
  var addEmJs = (cSig, body) => {
    var jsArgs = [];
    cSig = cSig.slice(1, -1);
    if (cSig != 'void') {
      cSig = cSig.split(',');
      for (var arg of cSig) {
        var jsArg = arg.split(' ').pop();
        jsArgs.push(jsArg.replaceAll('*', ''));
      }
    }
    var func = `(${jsArgs}) => ${body};`;
    return eval(func);
  };
  var onPostCtors = [];
  var addOnPostCtor = (cb) => {
    onPostCtors.push(cb);
  };
  var alignMemory = (size, alignment) => Math.ceil(size / alignment) * alignment;
  const STACK_ALIGN = 16;
  var getMemory = (size) => {
    if (runtimeInitialized) return _calloc(size, 1);
    var ret = ___heap_base;
    var end = ret + alignMemory(size, STACK_ALIGN);
    ___heap_base = end;
    var sbrk_ptr = _emscripten_get_sbrk_ptr();
    HEAPU32[(sbrk_ptr >>> 2) >>> 0] = end;
    return ret;
  };
  var isImmutableGlobal = (val) => {
    if (val instanceof WebAssembly.Global)
      try {
        val.value = val.value;
      } catch {
        return true;
      }
    return false;
  };
  var relocateExports = (exports, memoryBase = 0) => {
    function relocateExport(name, value) {
      if (isImmutableGlobal(value))
        return new WebAssembly.Global({ value: POINTER_WASM_TYPE }, value.value + memoryBase);
      return value;
    }
    var relocated = {};
    for (var e in exports) relocated[e] = relocateExport(0, exports[e]);
    return relocated;
  };
  const POINTER_JS_TYPE = 'number';
  var uleb128EncodeWithLen = (arr) => {
    const n = arr.length;
    return [n % 128 | 128, n >> 7, ...arr];
  };
  var wasmTypeCodes = { i: 127, p: 127, j: 126, f: 125, d: 124, e: 111 };
  var generateTypePack = (types) =>
    uleb128EncodeWithLen(
      Array.from(types, (type) => {
        var code = wasmTypeCodes[type];
        return code;
      }),
    );
  var wrapperModuleCache = {};
  var convertJsFunctionToWasm = (func, sig) => {
    var module = wrapperModuleCache[sig];
    if (!module) {
      var bytes = Uint8Array.of(
        0,
        97,
        115,
        109,
        1,
        0,
        0,
        0,
        1,
        ...uleb128EncodeWithLen([
          1,
          96,
          ...generateTypePack(sig.slice(1)),
          ...generateTypePack(sig[0] === 'v' ? '' : sig[0]),
        ]),
        2,
        7,
        1,
        1,
        101,
        1,
        102,
        0,
        0,
        7,
        5,
        1,
        1,
        102,
        0,
        0,
      );
      module = wrapperModuleCache[sig] = new WebAssembly.Module(bytes);
    }
    var instance = new WebAssembly.Instance(module, { e: { f: func } });
    var wrappedFunc = instance.exports['f'];
    return wrappedFunc;
  };
  var functionsInTableMap;
  var freeTableIndexes = [];
  var getEmptyTableSlot = () => {
    if (freeTableIndexes.length) return freeTableIndexes.pop();
    return wasmTable['grow'](1);
  };
  var wasmTableMirror = [];
  var getWasmTableEntry = (funcPtr) => {
    var func = wasmTableMirror[funcPtr];
    if (!func) wasmTableMirror[funcPtr] = func = wasmTable.get(funcPtr);
    return func;
  };
  var updateTableMap = (offset, count) => {
    if (functionsInTableMap)
      for (var i = offset; i < offset + count; i++) {
        var item = getWasmTableEntry(i);
        if (item) functionsInTableMap.set(item, i);
      }
  };
  var getFunctionAddress = (func) => {
    if (!functionsInTableMap) {
      functionsInTableMap = new WeakMap();
      updateTableMap(0, wasmTable.length);
    }
    return functionsInTableMap.get(func) || 0;
  };
  var setWasmTableEntry = (idx, func) => {
    wasmTable.set(idx, func);
    wasmTableMirror[idx] = wasmTable.get(idx);
  };
  var addFunctionInternal = (func, sig) => {
    var rtn = getFunctionAddress(func);
    if (rtn) return rtn;
    var ret = getEmptyTableSlot();
    try {
      setWasmTableEntry(ret, func);
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
      var wrapped = convertJsFunctionToWasm(func, sig);
      setWasmTableEntry(ret, wrapped);
    }
    functionsInTableMap.set(func, ret);
    return ret;
  };
  var dynCall = (sig, ptr, args = []) => {
    var func = getWasmTableEntry(ptr);
    var rtn = func(...args);
    return (function (rtn) {
      return sig[0] == 'p' ? rtn >>> 0 : rtn;
    })(rtn);
  };
  var createInvokeFunction =
    (sig) =>
    (ptr, ...args) => {
      var sp = stackSave();
      try {
        return dynCall(sig, ptr, args);
      } catch (e) {
        stackRestore(sp);
        if (!(e instanceof EmscriptenEH)) throw e;
        _setThrew(1, 0);
        if (sig[0] == 'j') return 0n;
      }
    };
  var createNamedFunction = (name, func) => Object.defineProperty(func, 'name', { value: name });
  var isSymbolDefined = (symName) => {
    var existing = wasmImports[symName];
    if (!existing || existing.stub) return false;
    return true;
  };
  var resolveGlobalSymbol = (symName) => {
    var sym;
    if (isSymbolDefined(symName)) sym = wasmImports[symName];
    else if (symName.startsWith('invoke_'))
      sym = wasmImports[symName] = createNamedFunction(
        symName,
        createInvokeFunction(symName.split('_')[1]),
      );
    return { sym, name: symName };
  };
  var reportUndefinedSymbols = () => {
    for (var symName of unresolvedSymbols) {
      var entry = GOT[symName];
      if (entry.value == UNDEFINED_ADDR) {
        var value = resolveGlobalSymbol(symName, true).sym;
        if (!value && !entry.required) {
          entry.value = 0;
          continue;
        }
        if (typeof value === 'function') entry.value = addFunctionInternal(value, value.sig);
        else if (typeof value === 'number') entry.value = value;
        else if (typeof value.value === POINTER_JS_TYPE) entry.value = value;
        else throw new Error(`bad export type for '${symName}': ${typeof value} (${value})`);
      }
    }
    unresolvedSymbols.clear();
  };
  var unwrapAsyncifyExport = (func) => func;
  var exportToAddress = (value) => {
    if (typeof value === 'function') return addFunctionInternal(value);
    return value.value;
  };
  var isGOTEntryDefined = (symName) => {
    var entry = GOT[symName];
    return entry && entry.value != UNDEFINED_ADDR;
  };
  var isInternalSym = (symName) =>
    [
      'memory',
      '__memory_base',
      '__table_base',
      '__stack_pointer',
      '__indirect_function_table',
      '__cpp_exception',
      '__c_longjmp',
      '__wasm_apply_data_relocs',
      '__dso_handle',
      '__tls_size',
      '__tls_align',
      '__set_stack_limits',
      '_emscripten_tls_init',
      '__wasm_init_tls',
      '__wasm_call_ctors',
      '__start_em_asm',
      '__stop_em_asm',
      '__start_em_js',
      '__stop_em_js',
      '__start_em_embind',
      '__stop_em_embind',
      '__rodata_end',
      '__rodata_start',
    ].includes(symName) || symName.startsWith('__em_js__');
  var setGOTEntry = (symName, addr) => {
    getGOTEntry(symName).value = addr;
  };
  var updateGOT = (exports, replace) => {
    for (var symName in exports) {
      var exportName = symName;
      if (isInternalSym(symName)) continue;
      var shouldReplace = replace;
      var value = exports[exportName];
      if (shouldReplace || !isGOTEntryDefined(symName)) {
        if (typeof value !== 'function' && typeof value.value !== POINTER_JS_TYPE) continue;
        var newValue = exportToAddress(value);
        setGOTEntry(symName, newValue);
      }
    }
  };
  var instantiateModule = (binary, metadata, flags, libName, localScope, handle) => {
    var memAlign = 2 ** metadata.memoryAlign;
    var memoryBase = metadata.memorySize
      ? alignMemory(getMemory(metadata.memorySize + memAlign), memAlign)
      : 0;
    var tableBase = metadata.tableSize ? wasmTable.length : 0;
    if (handle) {
      HEAP8[(handle + 8) >>> 0] = 1;
      HEAPU32[((handle + 12) >>> 2) >>> 0] = memoryBase;
      HEAP32[((handle + 16) >>> 2) >>> 0] = metadata.memorySize;
      HEAPU32[((handle + 20) >>> 2) >>> 0] = tableBase;
      HEAP32[((handle + 24) >>> 2) >>> 0] = metadata.tableSize;
    }
    if (metadata.tableSize) wasmTable.grow(metadata.tableSize);
    var moduleExports;
    function resolveSymbol(sym) {
      var resolved = resolveGlobalSymbol(sym).sym;
      if (!resolved && localScope) resolved = localScope[sym];
      if (!resolved) resolved = moduleExports[sym];
      return resolved;
    }
    var proxyHandler = {
      get(stubs, prop) {
        switch (prop) {
          case '__memory_base':
            return memoryBase;
          case '__table_base':
            return tableBase;
        }
        if (prop in wasmImports && !wasmImports[prop].stub) {
          var res = wasmImports[prop];
          res = unwrapAsyncifyExport(res);
          return res;
        }
        if (!(prop in stubs)) {
          var resolved;
          stubs[prop] = (...args) => {
            resolved ||= resolveSymbol(prop);
            return resolved(...args);
          };
        }
        return stubs[prop];
      },
    };
    var proxy = new Proxy({}, proxyHandler);
    var GOTProxy = new Proxy(metadata.weakImports, GOTHandler);
    var info = {
      'GOT.mem': GOTProxy,
      'GOT.func': GOTProxy,
      env: proxy,
      wasi_snapshot_preview1: proxy,
    };
    function postInstantiation(module, instance) {
      updateTableMap(tableBase, metadata.tableSize);
      moduleExports = relocateExports(instance.exports, memoryBase);
      updateGOT(moduleExports);
      if (!flags.allowUndefined) reportUndefinedSymbols();
      if ('__start_em_asm' in moduleExports) {
        var start = moduleExports['__start_em_asm'].value;
        var stop = moduleExports['__stop_em_asm'].value;
        start >>>= 0;
        stop >>>= 0;
        while (start < stop) {
          var jsString = UTF8ToString(start);
          addEmAsm(start, jsString);
          start = HEAPU8.indexOf(0, start) + 1;
        }
      }
      for (var name in moduleExports)
        if (name.startsWith('__em_js__')) {
          start = moduleExports[name].value;
          jsString = UTF8ToString(start);
          var [sig, body] = jsString.split('<::>');
          moduleExports[name.replace('__em_js__', '')] = addEmJs(sig, body);
          delete moduleExports[name];
        }
      var applyRelocs = moduleExports['__wasm_apply_data_relocs'];
      if (applyRelocs)
        if (runtimeInitialized) applyRelocs();
        else __RELOC_FUNCS__.push(applyRelocs);
      var init = moduleExports['__wasm_call_ctors'];
      if (init)
        if (runtimeInitialized) init();
        else addOnPostCtor(init);
      return moduleExports;
    }
    if (flags.loadAsync) {
      if (binary instanceof WebAssembly.Module) {
        var instance = new WebAssembly.Instance(binary, info);
        return Promise.resolve(postInstantiation(0, instance));
      }
      return WebAssembly.instantiate(binary, info).then(({ module, instance }) =>
        postInstantiation(0, instance),
      );
    }
    var module = binary instanceof WebAssembly.Module ? binary : new WebAssembly.Module(binary);
    instance = new WebAssembly.Instance(module, info);
    return postInstantiation(0, instance);
  };
  var loadWebAssemblyModule = (binary, flags, libName, localScope, handle) => {
    var metadata = getDylinkMetadata(binary);
    flags = { ...flags, rpath: { parentLibPath: libName, paths: metadata.runtimePaths } };
    if (flags.loadAsync)
      return metadata.neededDynlibs
        .reduce(
          (chain, needed) =>
            chain.then(() => {
              needed = findLibraryFS(needed, flags.rpath) ?? needed;
              return loadDynamicLibrary(needed, flags, localScope);
            }),
          Promise.resolve(),
        )
        .then(() => instantiateModule(binary, metadata, flags, libName, localScope, handle));
    for (var needed of metadata.neededDynlibs) {
      needed = findLibraryFS(needed, flags.rpath) ?? needed;
      loadDynamicLibrary(needed, flags, localScope);
    }
    return instantiateModule(binary, metadata, flags, libName, localScope, handle);
  };
  var mergeLibSymbols = (exports) => {
    for (var [sym, exp] of Object.entries(exports)) {
      const setImport = (target) => {
        if (!isSymbolDefined(target)) wasmImports[target] = exp;
      };
      setImport(sym);
      const main_alias = '__main_argc_argv';
      if (sym == 'main') setImport(main_alias);
      if (sym == main_alias) setImport('main');
    }
  };
  var registerWasmPlugin = () => {
    var wasmPlugin = {
      canHandle: (name) => !Module['noWasmDecoding'] && name.endsWith('.so'),
      handle: async (byteArray, name) => {
        try {
          var exports = await loadWebAssemblyModule(
            byteArray,
            { loadAsync: true, nodelete: true },
            name,
            {},
          );
        } catch (error) {
          throw new Error(`failed to instantiate wasm: ${name}: ${error}`);
        }
        preloadedWasm[name] = exports;
        return byteArray;
      },
    };
    preloadPlugins.push(wasmPlugin);
  };
  var preloadedWasm = {};
  function loadDynamicLibrary(
    libName,
    flags = { global: true, nodelete: true },
    localScope,
    handle,
  ) {
    var dso = LDSO.loadedLibsByName[libName];
    if (dso) {
      if (!flags.global) {
        if (localScope) Object.assign(localScope, dso.exports);
      } else if (!dso.global) {
        dso.global = true;
        mergeLibSymbols(dso.exports, libName);
      }
      if (flags.nodelete && dso.refcount !== 1 / 0) dso.refcount = 1 / 0;
      dso.refcount++;
      if (handle) LDSO.loadedLibsByHandle[handle] = dso;
      return flags.loadAsync ? Promise.resolve(true) : true;
    }
    dso = newDSO(libName, handle, 'loading');
    dso.refcount = flags.nodelete ? 1 / 0 : 1;
    dso.global = flags.global;
    function loadLibData() {
      if (handle) {
        var data = HEAPU32[((handle + 28) >>> 2) >>> 0];
        var dataSize = HEAPU32[((handle + 32) >>> 2) >>> 0];
        if (data && dataSize) {
          var libData = HEAP8.slice(data, data + dataSize);
          return flags.loadAsync ? Promise.resolve(libData) : libData;
        }
      }
      var f = findLibraryFS(libName, flags.rpath);
      if (f) {
        libData = FS.readFile(f, { encoding: 'binary' });
        return flags.loadAsync ? Promise.resolve(libData) : libData;
      }
      var libFile = locateFile(libName);
      if (flags.loadAsync) return asyncLoad(libFile);
      if (!readBinary)
        throw new Error(
          `${libFile}: file not found, and synchronous loading of external files is not available`,
        );
      return readBinary(libFile);
    }
    function getExports() {
      var preloaded = preloadedWasm[libName];
      if (preloaded) return flags.loadAsync ? Promise.resolve(preloaded) : preloaded;
      if (flags.loadAsync)
        return loadLibData().then((libData) =>
          loadWebAssemblyModule(libData, flags, libName, localScope, handle),
        );
      return loadWebAssemblyModule(loadLibData(), flags, libName, localScope, handle);
    }
    function moduleLoaded(exports) {
      if (dso.global) mergeLibSymbols(exports, libName);
      else if (localScope) Object.assign(localScope, exports);
      dso.exports = exports;
    }
    if (flags.loadAsync)
      return getExports().then((exports) => {
        moduleLoaded(exports);
        return true;
      });
    moduleLoaded(getExports());
    return true;
  }
  var loadDylibs = async () => {
    if (!dynamicLibraries.length) {
      reportUndefinedSymbols();
      return;
    }
    for (var lib of dynamicLibraries)
      await loadDynamicLibrary(lib, {
        loadAsync: true,
        global: true,
        nodelete: true,
        allowUndefined: true,
      });
    reportUndefinedSymbols();
  };
  var noExitRuntime = true;
  class ExceptionInfo {
    constructor(excPtr) {
      this.excPtr = excPtr;
      this.ptr = excPtr - 24;
    }
    set_type(type) {
      HEAPU32[((this.ptr + 4) >>> 2) >>> 0] = type;
    }
    get_type() {
      return HEAPU32[((this.ptr + 4) >>> 2) >>> 0];
    }
    set_destructor(destructor) {
      HEAPU32[((this.ptr + 8) >>> 2) >>> 0] = destructor;
    }
    get_destructor() {
      return HEAPU32[((this.ptr + 8) >>> 2) >>> 0];
    }
    set_caught(caught) {
      caught = caught ? 1 : 0;
      HEAP8[(this.ptr + 12) >>> 0] = caught;
    }
    get_caught() {
      return HEAP8[(this.ptr + 12) >>> 0] != 0;
    }
    set_rethrown(rethrown) {
      rethrown = rethrown ? 1 : 0;
      HEAP8[(this.ptr + 13) >>> 0] = rethrown;
    }
    get_rethrown() {
      return HEAP8[(this.ptr + 13) >>> 0] != 0;
    }
    init(type, destructor) {
      this.set_adjusted_ptr(0);
      this.set_type(type);
      this.set_destructor(destructor);
    }
    set_adjusted_ptr(adjustedPtr) {
      HEAPU32[((this.ptr + 16) >>> 2) >>> 0] = adjustedPtr;
    }
    get_adjusted_ptr() {
      return HEAPU32[((this.ptr + 16) >>> 2) >>> 0];
    }
  }
  var uncaughtExceptionCount = 0;
  var __Unwind_RaiseException = () => {
    abort();
  };
  function ___cxa_throw(ptr, type, destructor) {
    ptr >>>= 0;
    type >>>= 0;
    destructor >>>= 0;
    var info = new ExceptionInfo(ptr);
    info.init(type, destructor);
    uncaughtExceptionCount++;
    __Unwind_RaiseException(ptr);
  }
  ___cxa_throw.sig = 'vppp';
  const O_CLOEXEC = 524288;
  const AT_FDCWD = -100;
  var SYSCALLS = {
    currentUmask: 18,
    calculateAt(dirfd, path, allowEmpty = false) {
      if (PATH.isAbs(path)) return path;
      var dir;
      if (dirfd === AT_FDCWD) dir = FS.cwd();
      else {
        var dirstream = SYSCALLS.getStreamFromFD(dirfd);
        dir = dirstream.path;
      }
      if (path.length == 0) {
        if (!allowEmpty) throw new FS.ErrnoError(ENOENT);
        return dir;
      }
      return dir + '/' + path;
    },
    writeStat(buf, stat) {
      HEAPU32[(buf >>> 2) >>> 0] = stat.dev;
      HEAPU32[((buf + 4) >>> 2) >>> 0] = stat.mode;
      HEAPU32[((buf + 8) >>> 2) >>> 0] = stat.nlink;
      HEAPU32[((buf + 12) >>> 2) >>> 0] = stat.uid;
      HEAPU32[((buf + 16) >>> 2) >>> 0] = stat.gid;
      HEAPU32[((buf + 20) >>> 2) >>> 0] = stat.rdev;
      HEAP64[((buf + 24) >>> 3) >>> 0] = BigInt(stat.size);
      HEAP32[((buf + 32) >>> 2) >>> 0] = 4096;
      HEAP32[((buf + 36) >>> 2) >>> 0] = stat.blocks;
      var atime = stat.atime.getTime();
      var mtime = stat.mtime.getTime();
      var ctime = stat.ctime.getTime();
      HEAP64[((buf + 40) >>> 3) >>> 0] = BigInt(Math.floor(atime / 1e3));
      HEAPU32[((buf + 48) >>> 2) >>> 0] = (atime % 1e3) * 1e3 * 1e3;
      HEAP64[((buf + 56) >>> 3) >>> 0] = BigInt(Math.floor(mtime / 1e3));
      HEAPU32[((buf + 64) >>> 2) >>> 0] = (mtime % 1e3) * 1e3 * 1e3;
      HEAP64[((buf + 72) >>> 3) >>> 0] = BigInt(Math.floor(ctime / 1e3));
      HEAPU32[((buf + 80) >>> 2) >>> 0] = (ctime % 1e3) * 1e3 * 1e3;
      HEAP64[((buf + 88) >>> 3) >>> 0] = BigInt(stat.ino);
      return 0;
    },
    writeStatFs(buf, stats) {
      HEAPU32[((buf + 4) >>> 2) >>> 0] = stats.bsize;
      HEAPU32[((buf + 60) >>> 2) >>> 0] = stats.bsize;
      HEAP64[((buf + 8) >>> 3) >>> 0] = BigInt(stats.blocks);
      HEAP64[((buf + 16) >>> 3) >>> 0] = BigInt(stats.bfree);
      HEAP64[((buf + 24) >>> 3) >>> 0] = BigInt(stats.bavail);
      HEAP64[((buf + 32) >>> 3) >>> 0] = BigInt(stats.files);
      HEAP64[((buf + 40) >>> 3) >>> 0] = BigInt(stats.ffree);
      HEAPU32[((buf + 48) >>> 2) >>> 0] = stats.fsid;
      HEAPU32[((buf + 64) >>> 2) >>> 0] = stats.flags;
      HEAPU32[((buf + 56) >>> 2) >>> 0] = stats.namelen;
    },
    doMsync(addr, stream, len, flags, offset) {
      if (!FS.isFile(stream.node.mode)) throw new FS.ErrnoError(ENODEV);
      if (flags & MAP_PRIVATE) return 0;
      var buffer = HEAPU8.subarray(addr >>> 0, (addr + len) >>> 0);
      FS.msync(stream, buffer, offset, len, flags);
    },
    getStreamFromFD(fd) {
      var stream = FS.getStreamChecked(fd);
      return stream;
    },
    varargs: void 0,
    getStr(ptr) {
      var ret = UTF8ToString(ptr);
      return ret;
    },
  };
  function ___syscall_dup3(fd, newfd, flags) {
    try {
      if (fd === newfd) return -EINVAL;
      if (flags & ~O_CLOEXEC) return -EINVAL;
      var old = SYSCALLS.getStreamFromFD(fd);
      if (newfd < 0 || newfd >= FS_MAX_OPEN_FDS) return -EBADF;
      var existing = FS.getStream(newfd);
      if (existing) FS.close(existing);
      var stream = FS.dupStream(old, newfd);
      if (flags & O_CLOEXEC) stream.flags |= O_CLOEXEC;
      return stream.fd;
    } catch (e) {
      if (typeof FS === 'undefined' || !(e.name === 'ErrnoError')) throw e;
      return -e.errno;
    }
  }
  ___syscall_dup3.sig = 'iiii';
  const F_DUPFD = 0;
  const F_GETFD = 1;
  const F_GETFL = 3;
  const F_GETLK = 12;
  const F_SETFD = 2;
  const F_SETFL = 4;
  const F_SETLK = 13;
  const F_SETLKW = 14;
  const F_UNLCK = 2;
  const O_ASYNC = 8192;
  const O_DIRECT = 16384;
  const O_NOATIME = 262144;
  const O_NONBLOCK = 2048;
  var syscallGetVarargI = () => {
    var ret = HEAP32[(+SYSCALLS.varargs >>> 2) >>> 0];
    SYSCALLS.varargs += 4;
    return ret;
  };
  function ___syscall_fcntl64(fd, cmd, varargs) {
    varargs >>>= 0;
    SYSCALLS.varargs = varargs;
    try {
      var stream = SYSCALLS.getStreamFromFD(fd);
      switch (cmd) {
        case F_DUPFD:
          var arg = syscallGetVarargI();
          if (arg < 0) return -EINVAL;
          while (FS.streams[arg]) arg++;
          var newStream;
          newStream = FS.dupStream(stream, arg);
          return newStream.fd;
        case F_GETFD:
        case F_SETFD:
          return 0;
        case F_GETFL:
          return stream.flags;
        case F_SETFL:
          arg = syscallGetVarargI();
          var mask = O_APPEND | O_ASYNC | O_DIRECT | O_NOATIME | O_NONBLOCK;
          stream.flags = (stream.flags & ~mask) | (arg & mask);
          return 0;
        case F_GETLK:
          arg = syscallGetVarargP();
          HEAP16[((arg + 0) >>> 1) >>> 0] = F_UNLCK;
          return 0;
        case F_SETLK:
        case F_SETLKW:
          return 0;
      }
      return -EINVAL;
    } catch (e) {
      if (typeof FS === 'undefined' || !(e.name === 'ErrnoError')) throw e;
      return -e.errno;
    }
  }
  ___syscall_fcntl64.sig = 'iiip';
  function ___syscall_fstat64(fd, buf) {
    buf >>>= 0;
    try {
      return SYSCALLS.writeStat(buf, FS.fstat(fd));
    } catch (e) {
      if (typeof FS === 'undefined' || !(e.name === 'ErrnoError')) throw e;
      return -e.errno;
    }
  }
  ___syscall_fstat64.sig = 'iip';
  const FIONBIO = 21537;
  const FIONREAD = 21531;
  const NCCS = 32;
  const TCFLSH = 21515;
  const TCGETA = 21509;
  const TCGETS = 21505;
  const TCSETA = 21510;
  const TCSETAF = 21512;
  const TCSETAW = 21511;
  const TCSETS = 21506;
  const TCSETSF = 21508;
  const TCSETSW = 21507;
  const TIOCGPGRP = 21519;
  const TIOCGWINSZ = 21523;
  const TIOCSPGRP = 21520;
  const TIOCSWINSZ = 21524;
  function ___syscall_ioctl(fd, op, varargs) {
    varargs >>>= 0;
    SYSCALLS.varargs = varargs;
    try {
      var stream = SYSCALLS.getStreamFromFD(fd);
      switch (op) {
        case TCGETA:
          if (!stream.tty) return -ENOTTY;
          return 0;
        case TCGETS:
          if (!stream.tty) return -ENOTTY;
          if (stream.tty.ops.ioctl_tcgets) {
            var termios = stream.tty.ops.ioctl_tcgets(stream);
            var argp = syscallGetVarargP();
            HEAP32[(argp >>> 2) >>> 0] = termios.c_iflag || 0;
            HEAP32[((argp + 4) >>> 2) >>> 0] = termios.c_oflag || 0;
            HEAP32[((argp + 8) >>> 2) >>> 0] = termios.c_cflag || 0;
            HEAP32[((argp + 12) >>> 2) >>> 0] = termios.c_lflag || 0;
            for (var i = 0; i < NCCS; i++) HEAP8[(argp + i + 17) >>> 0] = termios.c_cc[i] || 0;
            return 0;
          }
          return 0;
        case TCSETA:
        case TCSETAW:
        case TCSETAF:
          if (!stream.tty) return -ENOTTY;
          return 0;
        case TCSETS:
        case TCSETSW:
        case TCSETSF:
          if (!stream.tty) return -ENOTTY;
          if (stream.tty.ops.ioctl_tcsets) {
            argp = syscallGetVarargP();
            var c_iflag = HEAP32[(argp >>> 2) >>> 0];
            var c_oflag = HEAP32[((argp + 4) >>> 2) >>> 0];
            var c_cflag = HEAP32[((argp + 8) >>> 2) >>> 0];
            var c_lflag = HEAP32[((argp + 12) >>> 2) >>> 0];
            var c_cc = [];
            for (i = 0; i < NCCS; i++) c_cc.push(HEAP8[(argp + i + 17) >>> 0]);
            return stream.tty.ops.ioctl_tcsets(stream.tty, op, {
              c_iflag,
              c_oflag,
              c_cflag,
              c_lflag,
              c_cc,
            });
          }
          return 0;
        case TIOCGPGRP:
          if (!stream.tty) return -ENOTTY;
          argp = syscallGetVarargP();
          HEAP32[(argp >>> 2) >>> 0] = 0;
          return 0;
        case TIOCSPGRP:
          if (!stream.tty) return -ENOTTY;
          return -EINVAL;
        case FIONBIO:
        case FIONREAD:
          argp = syscallGetVarargP();
          return FS.ioctl(stream, op, argp);
        case TIOCGWINSZ:
          if (!stream.tty) return -ENOTTY;
          if (stream.tty.ops.ioctl_tiocgwinsz) {
            var winsize = stream.tty.ops.ioctl_tiocgwinsz(stream.tty);
            argp = syscallGetVarargP();
            HEAP16[(argp >>> 1) >>> 0] = winsize[0];
            HEAP16[((argp + 2) >>> 1) >>> 0] = winsize[1];
          }
          return 0;
        case TIOCSWINSZ:
          if (!stream.tty) return -ENOTTY;
          return 0;
        case TCFLSH:
          if (!stream.tty) return -ENOTTY;
          return 0;
        default:
          return -EINVAL;
      }
    } catch (e) {
      if (typeof FS === 'undefined' || !(e.name === 'ErrnoError')) throw e;
      return -e.errno;
    }
  }
  ___syscall_ioctl.sig = 'iiip';
  function ___syscall_lstat64(path, buf) {
    path >>>= 0;
    buf >>>= 0;
    try {
      path = SYSCALLS.getStr(path);
      return SYSCALLS.writeStat(buf, FS.lstat(path));
    } catch (e) {
      if (typeof FS === 'undefined' || !(e.name === 'ErrnoError')) throw e;
      return -e.errno;
    }
  }
  ___syscall_lstat64.sig = 'ipp';
  const AT_EMPTY_PATH = 4096;
  const AT_NO_AUTOMOUNT = 2048;
  const AT_SYMLINK_NOFOLLOW = 256;
  function ___syscall_newfstatat(dirfd, path, buf, flags) {
    path >>>= 0;
    buf >>>= 0;
    try {
      path = SYSCALLS.getStr(path);
      var nofollow = flags & AT_SYMLINK_NOFOLLOW;
      var allowEmpty = flags & AT_EMPTY_PATH;
      flags &= ~(AT_SYMLINK_NOFOLLOW | AT_EMPTY_PATH | AT_NO_AUTOMOUNT);
      path = SYSCALLS.calculateAt(dirfd, path, allowEmpty);
      return SYSCALLS.writeStat(buf, nofollow ? FS.lstat(path) : FS.stat(path));
    } catch (e) {
      if (typeof FS === 'undefined' || !(e.name === 'ErrnoError')) throw e;
      return -e.errno;
    }
  }
  ___syscall_newfstatat.sig = 'iippi';
  function ___syscall_openat(dirfd, path, flags, varargs) {
    path >>>= 0;
    varargs >>>= 0;
    SYSCALLS.varargs = varargs;
    try {
      path = SYSCALLS.getStr(path);
      path = SYSCALLS.calculateAt(dirfd, path);
      var mode = varargs ? syscallGetVarargI() : 0;
      if (flags & O_CREAT) mode &= ~SYSCALLS.currentUmask;
      return FS.open(path, flags, mode).fd;
    } catch (e) {
      if (typeof FS === 'undefined' || !(e.name === 'ErrnoError')) throw e;
      return -e.errno;
    }
  }
  ___syscall_openat.sig = 'iipip';
  function ___syscall_stat64(path, buf) {
    path >>>= 0;
    buf >>>= 0;
    try {
      path = SYSCALLS.getStr(path);
      return SYSCALLS.writeStat(buf, FS.stat(path));
    } catch (e) {
      if (typeof FS === 'undefined' || !(e.name === 'ErrnoError')) throw e;
      return -e.errno;
    }
  }
  ___syscall_stat64.sig = 'ipp';
  var __abort_js = () => abort('');
  __abort_js.sig = 'v';
  var __emscripten_throw_longjmp = () => {
    throw new EmscriptenSjLj();
  };
  __emscripten_throw_longjmp.sig = 'v';
  const INT53_MAX = 9007199254740992;
  const INT53_MIN = -9007199254740992;
  var bigintToI53Checked = (num) => (num < INT53_MIN || num > INT53_MAX ? NaN : Number(num));
  var MONTH_DAYS_LEAP_CUMULATIVE = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];
  var MONTH_DAYS_REGULAR_CUMULATIVE = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  var isLeapYear = (year) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  var ydayFromDate = (date) => {
    var leap = isLeapYear(date.getFullYear());
    var monthDaysCumulative = leap ? MONTH_DAYS_LEAP_CUMULATIVE : MONTH_DAYS_REGULAR_CUMULATIVE;
    var yday = monthDaysCumulative[date.getMonth()] + date.getDate() - 1;
    return yday;
  };
  function __localtime_js(time, tmPtr) {
    time = bigintToI53Checked(time);
    tmPtr >>>= 0;
    var date = new Date(time * 1e3);
    if (isNaN(date.getTime())) return 1;
    HEAP32[(tmPtr >>> 2) >>> 0] = date.getSeconds();
    HEAP32[((tmPtr + 4) >>> 2) >>> 0] = date.getMinutes();
    HEAP32[((tmPtr + 8) >>> 2) >>> 0] = date.getHours();
    HEAP32[((tmPtr + 12) >>> 2) >>> 0] = date.getDate();
    HEAP32[((tmPtr + 16) >>> 2) >>> 0] = date.getMonth();
    HEAP32[((tmPtr + 20) >>> 2) >>> 0] = date.getFullYear() - 1900;
    HEAP32[((tmPtr + 24) >>> 2) >>> 0] = date.getDay();
    var yday = ydayFromDate(date) | 0;
    HEAP32[((tmPtr + 28) >>> 2) >>> 0] = yday;
    HEAP32[((tmPtr + 36) >>> 2) >>> 0] = -date.getTimezoneOffset() * 60;
    var start = new Date(date.getFullYear(), 0, 1);
    var summerOffset = new Date(date.getFullYear(), 6, 1).getTimezoneOffset();
    var winterOffset = start.getTimezoneOffset();
    var dst =
      (summerOffset != winterOffset &&
        date.getTimezoneOffset() == Math.min(winterOffset, summerOffset)) | 0;
    HEAP32[((tmPtr + 32) >>> 2) >>> 0] = dst;
    return 0;
  }
  __localtime_js.sig = 'ijp';
  const TZNAME_MAX = 16;
  function __tzset_js(timezone, daylight, std_name, dst_name) {
    timezone >>>= 0;
    daylight >>>= 0;
    std_name >>>= 0;
    dst_name >>>= 0;
    var currentYear = new Date().getFullYear();
    var winter = new Date(currentYear, 0, 1);
    var summer = new Date(currentYear, 6, 1);
    var winterOffset = winter.getTimezoneOffset();
    var summerOffset = summer.getTimezoneOffset();
    var stdTimezoneOffset = Math.max(winterOffset, summerOffset);
    HEAPU32[(timezone >>> 2) >>> 0] = stdTimezoneOffset * 60;
    HEAP32[(daylight >>> 2) >>> 0] = Number(winterOffset != summerOffset);
    var extractZone = (timezoneOffset) => {
      var sign = timezoneOffset >= 0 ? '-' : '+';
      var absOffset = Math.abs(timezoneOffset);
      var hours = String(Math.floor(absOffset / 60)).padStart(2, '0');
      var minutes = String(absOffset % 60).padStart(2, '0');
      return `UTC${sign}${hours}${minutes}`;
    };
    var winterName = extractZone(winterOffset);
    var summerName = extractZone(summerOffset);
    if (summerOffset < winterOffset) {
      stringToUTF8(winterName, std_name, TZNAME_MAX + 1);
      stringToUTF8(summerName, dst_name, TZNAME_MAX + 1);
    } else {
      stringToUTF8(winterName, dst_name, TZNAME_MAX + 1);
      stringToUTF8(summerName, std_name, TZNAME_MAX + 1);
    }
  }
  __tzset_js.sig = 'vpppp';
  const __WASI_CLOCKID_REALTIME = 0;
  const __WASI_CLOCKID_THREAD_CPUTIME_ID = 3;
  var checkWasiClock = (clock_id) =>
    clock_id >= __WASI_CLOCKID_REALTIME && clock_id <= __WASI_CLOCKID_THREAD_CPUTIME_ID;
  const nowIsMonotonic = 1;
  var _emscripten_date_now = () => Date.now();
  _emscripten_date_now.sig = 'd';
  var _emscripten_get_now = () => performance.now();
  _emscripten_get_now.sig = 'd';
  function _clock_time_get(clk_id, ignored_precision, ptime) {
    ignored_precision = bigintToI53Checked(ignored_precision);
    ptime >>>= 0;
    if (!checkWasiClock(clk_id)) return EINVAL;
    var now;
    if (clk_id === __WASI_CLOCKID_REALTIME) now = _emscripten_date_now();
    else if (nowIsMonotonic) now = _emscripten_get_now();
    else return ENOSYS;
    var nsec = Math.round(now * 1e6);
    HEAP64[(ptime >>> 3) >>> 0] = BigInt(nsec);
    return 0;
  }
  _clock_time_get.sig = 'iijp';
  var readEmAsmArgsArray = [];
  var readEmAsmArgs = (sigPtr, buf) => {
    readEmAsmArgsArray.length = 0;
    var ch;
    while ((ch = HEAPU8[sigPtr++ >>> 0])) {
      var wide = ch != 105;
      wide &= ch != 112;
      buf += wide && buf % 8 ? 4 : 0;
      readEmAsmArgsArray.push(
        ch == 112
          ? HEAPU32[(buf >>> 2) >>> 0]
          : ch == 106
            ? HEAP64[(buf >>> 3) >>> 0]
            : ch == 105
              ? HEAP32[(buf >>> 2) >>> 0]
              : HEAPF64[(buf >>> 3) >>> 0],
      );
      buf += wide ? 8 : 4;
    }
    return readEmAsmArgsArray;
  };
  var runEmAsmFunction = (code, sigPtr, argbuf) => {
    var args = readEmAsmArgs(sigPtr, argbuf);
    return ASM_CONSTS[code](...args);
  };
  function _emscripten_asm_const_int(code, sigPtr, argbuf) {
    code >>>= 0;
    sigPtr >>>= 0;
    argbuf >>>= 0;
    return runEmAsmFunction(code, sigPtr, argbuf);
  }
  _emscripten_asm_const_int.sig = 'ippp';
  var getHeapMax = () => 4294901760;
  var growMemory = (size) => {
    var oldHeapSize = wasmMemory.buffer.byteLength;
    var pages = ((size - oldHeapSize + 65535) / 65536) | 0;
    try {
      wasmMemory.grow(pages);
      updateMemoryViews();
      return 1;
    } catch (e) {}
  };
  function _emscripten_resize_heap(requestedSize) {
    requestedSize >>>= 0;
    var oldSize = HEAPU8.length;
    var maxHeapSize = getHeapMax();
    if (requestedSize > maxHeapSize) return false;
    for (var cutDown = 1; cutDown <= 4; cutDown *= 2) {
      var overGrownHeapSize = oldSize * (1 + 0.2 / cutDown);
      overGrownHeapSize = Math.min(overGrownHeapSize, requestedSize + 100663296);
      var newSize = Math.min(
        maxHeapSize,
        alignMemory(Math.max(requestedSize, overGrownHeapSize), 65536),
      );
      var replacement = growMemory(newSize);
      if (replacement) return true;
    }
    return false;
  }
  _emscripten_resize_heap.sig = 'ip';
  var ENV = {};
  var getExecutableName = () => thisProgram;
  var getEnvStrings = () => {
    if (!getEnvStrings.strings) {
      var lang = (globalThis.navigator?.language ?? 'C').replace('-', '_') + '.UTF-8';
      var env = {
        USER: 'web_user',
        LOGNAME: 'web_user',
        PATH: '/',
        PWD: '/',
        HOME: '/home/web_user',
        LANG: lang,
        _: getExecutableName(),
      };
      for (var x in ENV)
        if (ENV[x] === void 0) delete env[x];
        else env[x] = ENV[x];
      var strings = [];
      for (var x in env) strings.push(`${x}=${env[x]}`);
      getEnvStrings.strings = strings;
    }
    return getEnvStrings.strings;
  };
  function _environ_get(__environ, environ_buf) {
    __environ >>>= 0;
    environ_buf >>>= 0;
    var bufSize = 0;
    var envp = 0;
    for (var string of getEnvStrings()) {
      var ptr = environ_buf + bufSize;
      HEAPU32[((__environ + envp) >>> 2) >>> 0] = ptr;
      bufSize += stringToUTF8(string, ptr, 1 / 0) + 1;
      envp += 4;
    }
    return 0;
  }
  _environ_get.sig = 'ipp';
  function _environ_sizes_get(penviron_count, penviron_buf_size) {
    penviron_count >>>= 0;
    penviron_buf_size >>>= 0;
    var strings = getEnvStrings();
    HEAPU32[(penviron_count >>> 2) >>> 0] = strings.length;
    var bufSize = 0;
    for (var string of strings) bufSize += lengthBytesUTF8(string) + 1;
    HEAPU32[(penviron_buf_size >>> 2) >>> 0] = bufSize;
    return 0;
  }
  _environ_sizes_get.sig = 'ipp';
  var runtimeKeepaliveCounter = 0;
  var keepRuntimeAlive = () => noExitRuntime || runtimeKeepaliveCounter > 0;
  var _proc_exit = (code) => {
    EXITSTATUS = code;
    if (!keepRuntimeAlive()) {
      Module['onExit']?.(code);
      ABORT = true;
    }
    quit_(code, new ExitStatus(code));
  };
  _proc_exit.sig = 'vi';
  var exitJS = (status) => {
    EXITSTATUS = status;
    _proc_exit(status);
  };
  function _fd_close(fd) {
    try {
      var stream = SYSCALLS.getStreamFromFD(fd);
      FS.close(stream);
      return 0;
    } catch (e) {
      if (typeof FS === 'undefined' || !(e.name === 'ErrnoError')) throw e;
      return e.errno;
    }
  }
  _fd_close.sig = 'ii';
  const EWOULDBLOCK = 6;
  var doReadv = (stream, iov, iovcnt, offset) => {
    var ret = 0;
    for (var i = 0; i < iovcnt; i++) {
      var ptr = HEAPU32[(iov >>> 2) >>> 0];
      var len = HEAPU32[((iov + 4) >>> 2) >>> 0];
      iov += 8;
      try {
        var curr = FS.read(stream, HEAP8, ptr, len, offset);
      } catch (e) {
        if (ret > 0 && e instanceof FS.ErrnoError && (e.errno == EAGAIN || e.errno == EWOULDBLOCK))
          break;
        throw e;
      }
      if (curr < 0) return -1;
      ret += curr;
      if (curr < len) break;
      if (typeof offset !== 'undefined') offset += curr;
    }
    return ret;
  };
  function _fd_read(fd, iov, iovcnt, pnum) {
    iov >>>= 0;
    iovcnt >>>= 0;
    pnum >>>= 0;
    try {
      var stream = SYSCALLS.getStreamFromFD(fd);
      var num = doReadv(stream, iov, iovcnt);
      HEAPU32[(pnum >>> 2) >>> 0] = num;
      return 0;
    } catch (e) {
      if (typeof FS === 'undefined' || !(e.name === 'ErrnoError')) throw e;
      return e.errno;
    }
  }
  _fd_read.sig = 'iippp';
  function _fd_seek(fd, offset, whence, newOffset) {
    offset = bigintToI53Checked(offset);
    newOffset >>>= 0;
    try {
      if (isNaN(offset)) return EFBIG;
      var stream = SYSCALLS.getStreamFromFD(fd);
      FS.llseek(stream, offset, whence);
      HEAP64[(newOffset >>> 3) >>> 0] = BigInt(stream.position);
      if (stream.getdents && !offset && whence === SEEK_SET) stream.getdents = null;
      return 0;
    } catch (e) {
      if (typeof FS === 'undefined' || !(e.name === 'ErrnoError')) throw e;
      return e.errno;
    }
  }
  _fd_seek.sig = 'iijip';
  var doWritev = (stream, iov, iovcnt, offset) => {
    if (iovcnt == 1)
      return FS.write(
        stream,
        HEAP8,
        HEAPU32[(iov >>> 2) >>> 0],
        HEAPU32[((iov + 4) >>> 2) >>> 0],
        offset,
      );
    var total = 0;
    for (var i = 0, p = iov; i < iovcnt; i++, p += 8) total += HEAPU32[((p + 4) >>> 2) >>> 0];
    var view = new Uint8Array(total);
    var voff = 0;
    for (i = 0; i < iovcnt; i++, iov += 8) {
      var ptr = HEAPU32[(iov >>> 2) >>> 0];
      var len = HEAPU32[((iov + 4) >>> 2) >>> 0];
      view.set(HEAPU8.subarray(ptr >>> 0, (ptr + len) >>> 0), voff);
      voff += len;
    }
    return FS.write(stream, view, 0, total, offset);
  };
  function _fd_write(fd, iov, iovcnt, pnum) {
    iov >>>= 0;
    iovcnt >>>= 0;
    pnum >>>= 0;
    try {
      var stream = SYSCALLS.getStreamFromFD(fd);
      var num = doWritev(stream, iov, iovcnt);
      HEAPU32[(pnum >>> 2) >>> 0] = num;
      return 0;
    } catch (e) {
      if (typeof FS === 'undefined' || !(e.name === 'ErrnoError')) throw e;
      return e.errno;
    }
  }
  _fd_write.sig = 'iippp';
  function _mergetypes(...args) {
    return wasmImports['mergetypes'](...args);
  }
  _mergetypes.stub = true;
  function _qh_buildhull(...args) {
    return wasmImports['qh_buildhull'](...args);
  }
  _qh_buildhull.stub = true;
  function _qh_check_output(...args) {
    return wasmImports['qh_check_output'](...args);
  }
  _qh_check_output.stub = true;
  function _qh_check_points(...args) {
    return wasmImports['qh_check_points'](...args);
  }
  _qh_check_points.stub = true;
  function _qh_checkconvex(...args) {
    return wasmImports['qh_checkconvex'](...args);
  }
  _qh_checkconvex.stub = true;
  function _qh_compare_anglemerge(...args) {
    return wasmImports['qh_compare_anglemerge'](...args);
  }
  _qh_compare_anglemerge.stub = true;
  function _qh_compare_facetarea(...args) {
    return wasmImports['qh_compare_facetarea'](...args);
  }
  _qh_compare_facetarea.stub = true;
  function _qh_compare_facetmerge(...args) {
    return wasmImports['qh_compare_facetmerge'](...args);
  }
  _qh_compare_facetmerge.stub = true;
  function _qh_compare_facetvisit(...args) {
    return wasmImports['qh_compare_facetvisit'](...args);
  }
  _qh_compare_facetvisit.stub = true;
  function _qh_compare_nummerge(...args) {
    return wasmImports['qh_compare_nummerge'](...args);
  }
  _qh_compare_nummerge.stub = true;
  function _qh_comparevisit(...args) {
    return wasmImports['qh_comparevisit'](...args);
  }
  _qh_comparevisit.stub = true;
  function _qh_errexit(...args) {
    return wasmImports['qh_errexit'](...args);
  }
  _qh_errexit.stub = true;
  function _qh_fprintf(...args) {
    return wasmImports['qh_fprintf'](...args);
  }
  _qh_fprintf.stub = true;
  function _qh_free(...args) {
    return wasmImports['qh_free'](...args);
  }
  _qh_free.stub = true;
  function _qh_freebuild(...args) {
    return wasmImports['qh_freebuild'](...args);
  }
  _qh_freebuild.stub = true;
  function _qh_freeqhull(...args) {
    return wasmImports['qh_freeqhull'](...args);
  }
  _qh_freeqhull.stub = true;
  function _qh_init_B(...args) {
    return wasmImports['qh_init_B'](...args);
  }
  _qh_init_B.stub = true;
  function _qh_initbuild(...args) {
    return wasmImports['qh_initbuild'](...args);
  }
  _qh_initbuild.stub = true;
  function _qh_initflags(...args) {
    return wasmImports['qh_initflags'](...args);
  }
  _qh_initflags.stub = true;
  function _qh_initqhull_start(...args) {
    return wasmImports['qh_initqhull_start'](...args);
  }
  _qh_initqhull_start.stub = true;
  function _qh_joggleinput(...args) {
    return wasmImports['qh_joggleinput'](...args);
  }
  _qh_joggleinput.stub = true;
  function _qh_lib_check(...args) {
    return wasmImports['qh_lib_check'](...args);
  }
  _qh_lib_check.stub = true;
  function _qh_memcheck(...args) {
    return wasmImports['qh_memcheck'](...args);
  }
  _qh_memcheck.stub = true;
  function _qh_memfreeshort(...args) {
    return wasmImports['qh_memfreeshort'](...args);
  }
  _qh_memfreeshort.stub = true;
  function _qh_meminit(...args) {
    return wasmImports['qh_meminit'](...args);
  }
  _qh_meminit.stub = true;
  function _qh_new_qhull(...args) {
    return wasmImports['qh_new_qhull'](...args);
  }
  _qh_new_qhull.stub = true;
  function _qh_nextfacet2d(...args) {
    return wasmImports['qh_nextfacet2d'](...args);
  }
  _qh_nextfacet2d.stub = true;
  function _qh_option(...args) {
    return wasmImports['qh_option'](...args);
  }
  _qh_option.stub = true;
  function _qh_prepare_output(...args) {
    return wasmImports['qh_prepare_output'](...args);
  }
  _qh_prepare_output.stub = true;
  function _qh_printvnorm(...args) {
    return wasmImports['qh_printvnorm'](...args);
  }
  _qh_printvnorm.stub = true;
  function _qh_printvridge(...args) {
    return wasmImports['qh_printvridge'](...args);
  }
  _qh_printvridge.stub = true;
  function _qh_produce_output(...args) {
    return wasmImports['qh_produce_output'](...args);
  }
  _qh_produce_output.stub = true;
  function _qh_qhull(...args) {
    return wasmImports['qh_qhull'](...args);
  }
  _qh_qhull.stub = true;
  function _qh_rboxpoints2(...args) {
    return wasmImports['qh_rboxpoints2'](...args);
  }
  _qh_rboxpoints2.stub = true;
  function _qh_setfeasible(...args) {
    return wasmImports['qh_setfeasible'](...args);
  }
  _qh_setfeasible.stub = true;
  function _qh_sethalfspace_all(...args) {
    return wasmImports['qh_sethalfspace_all'](...args);
  }
  _qh_sethalfspace_all.stub = true;
  function _qh_version(...args) {
    return wasmImports['qh_version'](...args);
  }
  _qh_version.stub = true;
  function _qh_version2(...args) {
    return wasmImports['qh_version2'](...args);
  }
  _qh_version2.stub = true;
  function _qh_zero(...args) {
    return wasmImports['qh_zero'](...args);
  }
  _qh_zero.stub = true;
  var handleException = (e) => {
    if (e instanceof ExitStatus || e == 'unwind') return EXITSTATUS;
    quit_(1, e);
  };
  var getCFunc = (ident) => {
    var func = Module['_' + ident];
    return func;
  };
  var writeArrayToMemory = (array, buffer) => {
    HEAP8.set(array, buffer >>> 0);
  };
  var ccall = (ident, returnType, argTypes, args) => {
    var toC = {
      string: (str) => {
        var ret = 0;
        if (str !== null && str !== void 0 && str !== 0) ret = stringToUTF8OnStack(str);
        return ret;
      },
      array: (arr) => {
        var ret = stackAlloc(arr.length);
        writeArrayToMemory(arr, ret);
        return ret;
      },
    };
    function convertReturnValue(ret) {
      if (returnType === 'string') return UTF8ToString(ret);
      if (returnType === 'pointer') return ret >>> 0;
      if (returnType === 'boolean') return Boolean(ret);
      return ret;
    }
    var func = getCFunc(ident);
    var cArgs = [];
    var stack = 0;
    if (args)
      for (var i = 0; i < args.length; i++) {
        var converter = toC[argTypes[i]];
        if (converter) {
          if (!stack) stack = stackSave();
          cArgs[i] = converter(args[i]);
        } else cArgs[i] = args[i];
      }
    var ret = func(...cArgs);
    ret = (function (ret) {
      if (stack) stackRestore(stack);
      return convertReturnValue(ret);
    })(ret);
    return ret;
  };
  var FS_createPath = (...args) => FS.createPath(...args);
  var FS_unlink = (...args) => FS.unlink(...args);
  var FS_createLazyFile = (...args) => FS.createLazyFile(...args);
  var FS_createDevice = (...args) => FS.createDevice(...args);
  var syscallGetVarargP = syscallGetVarargI;
  var _exit = exitJS;
  _exit.sig = 'vi';
  FS.createPreloadedFile = FS_createPreloadedFile;
  FS.preloadFile = FS_preloadFile;
  FS.staticInit();
  registerWasmPlugin();
  if (Module['noExitRuntime']) noExitRuntime = Module['noExitRuntime'];
  if (Module['print']) out = Module['print'];
  if (Module['printErr']) err = Module['printErr'];
  if (Module['dynamicLibraries']) dynamicLibraries = Module['dynamicLibraries'];
  if (Module['arguments']) programArgs = Module['arguments'];
  if (Module['thisProgram']) thisProgram = Module['thisProgram'];
  var preInit = Module['preInit'];
  if (preInit) {
    if (typeof preInit === 'function') Module['preInit'] = preInit = [preInit];
    while (preInit.length > 0) preInit.shift()();
  }
  Module['addRunDependency'] = addRunDependency;
  Module['removeRunDependency'] = removeRunDependency;
  Module['ccall'] = ccall;
  Module['FS_preloadFile'] = FS_preloadFile;
  Module['FS_unlink'] = FS_unlink;
  Module['FS_createPath'] = FS_createPath;
  Module['FS_createDevice'] = FS_createDevice;
  Module['FS'] = FS;
  Module['FS_createDataFile'] = FS_createDataFile;
  Module['FS_createLazyFile'] = FS_createLazyFile;
  var ASM_CONSTS = {
    27060: ($0, $1) => {
      self.gds_info_log(UTF8ToString($0), $1);
    },
    27105: ($0, $1, $2, $3, $4, $5, $6, $7, $8, $9) => {
      var design_name = UTF8ToString($0);
      var stats = {
        designs: $1,
        shape_tags: $2,
        label_tags: $3,
        num_polygons: $4,
        num_paths: $5,
        num_references: $6,
        num_labels: $7,
        unit: $8,
        precision: $9,
      };
      gds_stats(design_name, stats);
    },
    27343: ($0, $1, $2, $3, $4, $5) => {
      let bounds = { min_x: $1, min_y: $2, max_x: $3, max_y: $4 };
      gds_add_cell(UTF8ToString($0), bounds, $5);
    },
    27457: ($0, $1, $2, $3, $4, $5, $6, $7, $8) => {
      gds_add_mesh(UTF8ToString($0), UTF8ToString($1), $2, $3, $4, $5, $6, $7, $8);
    },
    27539: ($0, $1, $2, $3, $4, $5, $6, $7, $8) => {
      gds_add_lines(UTF8ToString($0), UTF8ToString($1), $2, $3, $4, $5, $6, $7, $8);
    },
    27622: ($0, $1, $2, $3, $4, $5, $6) => {
      gds_add_label(UTF8ToString($0), $1, $2, UTF8ToString($3), $4, $5, $6);
    },
    27697: ($0, $1, $2, $3, $4, $5, $6) => {
      gds_add_reference(UTF8ToString($0), UTF8ToString($1), UTF8ToString($2), $3, $4, $5, $6);
    },
    27787: () => {
      gds_finished_references();
    },
    27818: ($0) => {
      gds_process_progress($0);
    },
  };
  var _clock,
    _strlen,
    _strcmp,
    _addProcessLayer,
    _strncpy,
    _processGDS,
    _free,
    _processCells,
    _malloc,
    _ldexp,
    _calloc,
    _fiprintf,
    _cos,
    _sin,
    _memcmp,
    _snprintf,
    _time,
    _asin,
    __emscripten_find_dylib,
    _fflush,
    _fgets,
    _strchr,
    _vfprintf,
    _freopen,
    _localtime,
    _pow,
    _qsort,
    _strcat,
    _strcpy,
    _strncat,
    _strncmp,
    _strpbrk,
    _strrchr,
    _strstr,
    _strtod,
    _strtol,
    _toupper,
    _emscripten_get_sbrk_ptr,
    _setThrew,
    ___wasm_setjmp,
    ___wasm_setjmp_test,
    _emscripten_longjmp,
    _getTempRet0,
    _setTempRet0,
    __emscripten_stack_restore,
    __emscripten_stack_alloc,
    _emscripten_stack_get_current,
    memory,
    ___stack_pointer,
    __indirect_function_table,
    ___memory_base,
    ___table_base,
    _stderr,
    _stdin,
    ___heap_base,
    ___THREW__,
    ___threwValue,
    wasmTable,
    wasmMemory;
  function assignWasmExports(wasmExports) {
    _clock = wasmExports['clock'];
    _strlen = wasmExports['strlen'];
    _strcmp = wasmExports['strcmp'];
    _addProcessLayer = Module['_addProcessLayer'] = wasmExports['addProcessLayer'];
    _strncpy = wasmExports['strncpy'];
    _processGDS = Module['_processGDS'] = wasmExports['processGDS'];
    _free = Module['_free'] = wasmExports['free'];
    _processCells = Module['_processCells'] = wasmExports['processCells'];
    _malloc = Module['_malloc'] = wasmExports['malloc'];
    _ldexp = wasmExports['ldexp'];
    _calloc = wasmExports['calloc'];
    _fiprintf = wasmExports['fiprintf'];
    _cos = wasmExports['cos'];
    _sin = wasmExports['sin'];
    _memcmp = wasmExports['memcmp'];
    _snprintf = wasmExports['snprintf'];
    _time = wasmExports['time'];
    _asin = wasmExports['asin'];
    __emscripten_find_dylib = wasmExports['_emscripten_find_dylib'];
    _fflush = wasmExports['fflush'];
    _fgets = wasmExports['fgets'];
    _strchr = wasmExports['strchr'];
    _vfprintf = wasmExports['vfprintf'];
    _freopen = wasmExports['freopen'];
    _localtime = wasmExports['localtime'];
    _pow = wasmExports['pow'];
    _qsort = wasmExports['qsort'];
    _strcat = wasmExports['strcat'];
    _strcpy = wasmExports['strcpy'];
    _strncat = wasmExports['strncat'];
    _strncmp = wasmExports['strncmp'];
    _strpbrk = wasmExports['strpbrk'];
    _strrchr = wasmExports['strrchr'];
    _strstr = wasmExports['strstr'];
    _strtod = wasmExports['strtod'];
    _strtol = wasmExports['strtol'];
    _toupper = wasmExports['toupper'];
    _emscripten_get_sbrk_ptr = wasmExports['emscripten_get_sbrk_ptr'];
    _setThrew = wasmExports['setThrew'];
    ___wasm_setjmp = wasmExports['__wasm_setjmp'];
    ___wasm_setjmp_test = wasmExports['__wasm_setjmp_test'];
    _emscripten_longjmp = wasmExports['emscripten_longjmp'];
    _getTempRet0 = wasmExports['getTempRet0'];
    _setTempRet0 = wasmExports['setTempRet0'];
    __emscripten_stack_restore = wasmExports['_emscripten_stack_restore'];
    __emscripten_stack_alloc = wasmExports['_emscripten_stack_alloc'];
    _emscripten_stack_get_current = wasmExports['emscripten_stack_get_current'];
    memory = wasmMemory = wasmExports['memory'];
    ___stack_pointer = wasmExports['__stack_pointer'];
    __indirect_function_table = wasmTable = wasmExports['__indirect_function_table'];
    ___memory_base = wasmExports['__memory_base'].value >>> 0;
    ___table_base = wasmExports['__table_base'].value >>> 0;
    _stderr = wasmExports['stderr'].value >>> 0;
    _stdin = wasmExports['stdin'].value >>> 0;
    ___heap_base = wasmExports['__heap_base'].value >>> 0;
    ___THREW__ = wasmExports['__THREW__'].value >>> 0;
    ___threwValue = wasmExports['__threwValue'].value >>> 0;
  }
  var wasmImports = {
    __cxa_throw: ___cxa_throw,
    __syscall_dup3: ___syscall_dup3,
    __syscall_fcntl64: ___syscall_fcntl64,
    __syscall_ioctl: ___syscall_ioctl,
    __syscall_openat: ___syscall_openat,
    __syscall_stat64: ___syscall_stat64,
    _abort_js: __abort_js,
    _emscripten_throw_longjmp: __emscripten_throw_longjmp,
    _localtime_js: __localtime_js,
    _tzset_js: __tzset_js,
    clock_time_get: _clock_time_get,
    emscripten_asm_const_int: _emscripten_asm_const_int,
    emscripten_date_now: _emscripten_date_now,
    emscripten_resize_heap: _emscripten_resize_heap,
    environ_get: _environ_get,
    environ_sizes_get: _environ_sizes_get,
    exit: _exit,
    fd_close: _fd_close,
    fd_read: _fd_read,
    fd_seek: _fd_seek,
    fd_write: _fd_write,
    mergetypes: _mergetypes,
    qh_buildhull: _qh_buildhull,
    qh_check_output: _qh_check_output,
    qh_check_points: _qh_check_points,
    qh_checkconvex: _qh_checkconvex,
    qh_compare_anglemerge: _qh_compare_anglemerge,
    qh_compare_facetarea: _qh_compare_facetarea,
    qh_compare_facetmerge: _qh_compare_facetmerge,
    qh_compare_facetvisit: _qh_compare_facetvisit,
    qh_compare_nummerge: _qh_compare_nummerge,
    qh_comparevisit: _qh_comparevisit,
    qh_errexit: _qh_errexit,
    qh_fprintf: _qh_fprintf,
    qh_free: _qh_free,
    qh_freebuild: _qh_freebuild,
    qh_freeqhull: _qh_freeqhull,
    qh_init_B: _qh_init_B,
    qh_initbuild: _qh_initbuild,
    qh_initflags: _qh_initflags,
    qh_initqhull_start: _qh_initqhull_start,
    qh_joggleinput: _qh_joggleinput,
    qh_lib_check: _qh_lib_check,
    qh_memcheck: _qh_memcheck,
    qh_memfreeshort: _qh_memfreeshort,
    qh_meminit: _qh_meminit,
    qh_new_qhull: _qh_new_qhull,
    qh_nextfacet2d: _qh_nextfacet2d,
    qh_option: _qh_option,
    qh_prepare_output: _qh_prepare_output,
    qh_printvnorm: _qh_printvnorm,
    qh_printvridge: _qh_printvridge,
    qh_produce_output: _qh_produce_output,
    qh_qhull: _qh_qhull,
    qh_rboxpoints2: _qh_rboxpoints2,
    qh_setfeasible: _qh_setfeasible,
    qh_sethalfspace_all: _qh_sethalfspace_all,
    qh_version: _qh_version,
    qh_version2: _qh_version2,
    qh_zero: _qh_zero,
  };
  function applySignatureConversions(wasmExports) {
    var makeWrapper_pp = (f) => (a0) => f(a0) >>> 0;
    var makeWrapper_pppp = (f) => (a0, a1, a2) => f(a0, a1, a2) >>> 0;
    var makeWrapper_ppp = (f) => (a0, a1) => f(a0, a1) >>> 0;
    var makeWrapper_pp_ = (f) => (a0, a1) => f(a0, a1) >>> 0;
    var makeWrapper_p = (f) => () => f() >>> 0;
    var origExports = wasmExports;
    wasmExports = {};
    wasmExports['strlen'] = makeWrapper_pp(origExports['strlen']);
    wasmExports['strncpy'] = makeWrapper_pppp(origExports['strncpy']);
    wasmExports['malloc'] = makeWrapper_pp(origExports['malloc']);
    wasmExports['calloc'] = makeWrapper_ppp(origExports['calloc']);
    wasmExports['_emscripten_find_dylib'] = (
      (f) => (a0, a1, a2, a3) =>
        f(a0, a1, a2, a3) >>> 0
    )(origExports['_emscripten_find_dylib']);
    wasmExports['fgets'] = (
      (f) => (a0, a1, a2) =>
        f(a0, a1, a2) >>> 0
    )(origExports['fgets']);
    wasmExports['strchr'] = makeWrapper_pp_(origExports['strchr']);
    wasmExports['freopen'] = makeWrapper_pppp(origExports['freopen']);
    wasmExports['localtime'] = makeWrapper_pp(origExports['localtime']);
    wasmExports['strcat'] = makeWrapper_ppp(origExports['strcat']);
    wasmExports['strcpy'] = makeWrapper_ppp(origExports['strcpy']);
    wasmExports['strncat'] = makeWrapper_pppp(origExports['strncat']);
    wasmExports['strpbrk'] = makeWrapper_ppp(origExports['strpbrk']);
    wasmExports['strrchr'] = makeWrapper_pp_(origExports['strrchr']);
    wasmExports['strstr'] = makeWrapper_ppp(origExports['strstr']);
    wasmExports['strtol'] = (
      (f) => (a0, a1, a2) =>
        f(a0, a1, a2) >>> 0
    )(origExports['strtol']);
    wasmExports['emscripten_get_sbrk_ptr'] = makeWrapper_p(origExports['emscripten_get_sbrk_ptr']);
    wasmExports['_emscripten_stack_alloc'] = makeWrapper_pp(origExports['_emscripten_stack_alloc']);
    wasmExports['emscripten_stack_get_current'] = makeWrapper_p(
      origExports['emscripten_stack_get_current'],
    );
    Object.setPrototypeOf(wasmExports, origExports);
    return wasmExports;
  }
  function callMain(args = []) {
    var entryFunction = resolveGlobalSymbol('main').sym;
    if (!entryFunction) return;
    args.unshift(thisProgram);
    var argc = args.length;
    var argv = stackAlloc((argc + 1) * 4);
    var argv_ptr = argv;
    for (var arg of args) {
      HEAPU32[(argv_ptr >>> 2) >>> 0] = stringToUTF8OnStack(arg);
      argv_ptr += 4;
    }
    HEAPU32[(argv_ptr >>> 2) >>> 0] = 0;
    try {
      var ret = entryFunction(argc, argv);
      exitJS(ret, true);
      return ret;
    } catch (e) {
      return handleException(e);
    }
  }
  async function run(args = programArgs) {
    preRun();
    if (runDependencies) await resolveRunDependencies();
    var setStatus = Module['setStatus'];
    if (setStatus) {
      setStatus('Running...');
      await new Promise((resolve) => setTimeout(resolve, 1));
      setTimeout(setStatus, 1, '');
    }
    if (ABORT) return;
    initRuntime();
    Module['onRuntimeInitialized']?.();
    var noInitialRun = Module['noInitialRun'] || false;
    if (!noInitialRun) callMain(args);
    postRun();
  }
  var wasmExports;
  wasmExports = await createWasm();
  await run();
  return Module;
}
export default Module;
