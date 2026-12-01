// SQLite gets random, read-only page access to the already opened OPFS file.
export function registerReader(sqlite, handle) {
  const {capi:c, wasm:w} = sqlite;
  const io=new c.sqlite3_io_methods();
  const vfs=new c.sqlite3_vfs();
  io.$iVersion=1;
  vfs.$iVersion=1;
  vfs.$szOsFile=c.sqlite3_file.structInfo.sizeof;
  vfs.$mxPathname=128;
  function identical(z){return z && w.cstrToJs(z)==='companion.sqlite';}
  const ok=()=>0;
  sqlite.vfs.installVfs({
    io:{struct:io,methods:{
      xClose:(_file)=>0,
      xRead:(_file,dst,count,offset)=>{
        try {
          const target=w.heap8u().subarray(Number(dst),Number(dst)+count);
          const read=handle.read(target,{at:Number(offset)});
          if(read===count)return 0;
          target.fill(0,read);
          return c.SQLITE_IOERR_SHORT_READ;
        }catch{return c.SQLITE_IOERR_READ;}
      },
      xFileSize:(_file,out)=>{try{w.poke64(out,BigInt(handle.getSize()));return 0;}catch{return c.SQLITE_IOERR;}},
      xWrite:(_file,_src,_count,_offset)=>c.SQLITE_READONLY,
      xTruncate:(_file,_size)=>c.SQLITE_READONLY,
      xSync:(_file,_flags)=>0,
      xLock:(_file,_level)=>0,
      xUnlock:(_file,_level)=>0,
      xCheckReservedLock:(_file,result)=>{w.poke32(result,0);return 0;},
      xFileControl:(_file,_op,_arg)=>c.SQLITE_NOTFOUND,
      xSectorSize:(_file)=>4096,
      xDeviceCharacteristics:(_file)=>c.SQLITE_IOCAP_IMMUTABLE,
    }},
    vfs:{name:'asa-companion-reader',struct:vfs,methods:{
      xOpen:(_v,z,file,flags,out)=>{
        if(!(flags & c.SQLITE_OPEN_MAIN_DB) || !identical(z))return c.SQLITE_CANTOPEN;
        const f=new c.sqlite3_file(file);
        f.$pMethods=io.pointer;f.dispose();
        if(out)w.poke32(out,c.SQLITE_OPEN_READONLY | c.SQLITE_OPEN_MAIN_DB);
        return 0;
      },
      xDelete:(_v,_name,_sync)=>c.SQLITE_READONLY,
      xAccess:(_v,z,_flags,out)=>{w.poke32(out,identical(z)?1:0);return 0;},
      xFullPathname:(_v,z,n,out)=>{
        if(!identical(z) || n<17)return c.SQLITE_CANTOPEN;
        w.cstrncpy(out,z,n);return 0;
      },
      xRandomness:(_v,n,out)=>{crypto.getRandomValues(w.heap8u().subarray(Number(out),Number(out)+n));return n;},
      xSleep:(_v,_usec)=>0,
      xCurrentTime:(_v,out)=>{w.poke(out,2440587.5+Date.now()/86400000,'double');return 0;},
      xGetLastError:(_v,_n,_out)=>0,
    }},
  });
  return ()=>{c.sqlite3_vfs_unregister(vfs.pointer);vfs.dispose();io.dispose();};
}
