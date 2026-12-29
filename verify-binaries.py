"""Check architecture, static Linux linkage, and the macOS loader commands and embedded CodeDirectory."""
from pathlib import Path
import hashlib,json,struct
HERE=Path(__file__).resolve().parent
def at(fmt,b,off):
    return struct.unpack_from(fmt,b,off)
def apple(b,arm):
    magic,cpu,sub,kind,count,size,flags,res=at('<8I',b,0)
    assert magic==0xfeedfacf and cpu==(0x100000c if arm else 0x1000007) and kind==2
    offset=32;cmds=[];libs=[];entry=None;sig=None;minimum=0
    tls={}
    for i in range(count):
        c,n=at('<II',b,offset)
        assert n>=8 and offset+n<=32+size
        cmds.append(c)
        if c==0x19:  # LC_SEGMENT_64
            sections=at('<I',b,offset+64)[0]
            assert 72+80*sections<=n
            for j in range(sections):
                pos=offset+72+80*j
                section=b[pos:pos+16].split(b'\0')[0]
                if section in (b'__thread_data',b'__thread_bss'):
                    tls[section]=at('<Q',b,pos+32)[0]
        if c==0x80000028:entry=at('<Q',b,offset+8)[0]
        if c==0xc:
            start=offset+at('<I',b,offset+8)[0]
            libs.append(b[start:offset+n].split(b'\0')[0].decode())
        if c==0x32:minimum=at('<I',b,offset+12)[0]
        if c==0x24:minimum=at('<I',b,offset+8)[0]
        if c==0x1d:sig=at('<II',b,offset+8)
        offset+=n
    assert entry and entry<len(b) and libs and offset==32+size
    assert minimum==15<<16, minimum
    # Blood's runtime uses aligned SIMD stores into the per-thread copy.
    assert len(tls)==2 and all(addr%16==0 for addr in tls.values()), tls
    signature=None
    if sig:
        pos,n=sig
        magic,length,slots=at('>III',b,pos)
        assert magic==0xfade0cc0 and length<=n
        for i in range(slots):
            slot,delta=at('>II',b,pos+12+8*i)
            if slot:continue
            start=pos+delta
            magic,length,version,flags,hash_offset,ident,special,pages,end=at('>9I',b,start)
            hash_size,hash_type,_,log_page=at('>4B',b,start+36)
            assert magic==0xfade0c02 and hash_size==32 and hash_type==2 and end==pos
            page=1<<log_page
            assert pages==(end+page-1)//page
            for j in range(pages):
                expected=b[start+hash_offset+j*32:start+hash_offset+j*32+32]
                assert hashlib.sha256(b[j*page:min(end,(j+1)*page)]).digest()==expected
            signature=dict(ad_hoc=bool(flags&2),verified_pages=pages)
    if arm:assert signature and signature['ad_hoc']
    return dict(format='Mach-O',minimum='15.0',libraries=libs,entry=entry,signature=signature)
def check(p):
    b=p.read_bytes()
    if 'linux' in p.name:
        assert b[:6]==b'\x7fELF\x02\x01' and at('<H',b,18)[0]==(183 if 'arm64' in p.name else 62)
        off=at('<Q',b,32)[0]
        step,count=at('<HH',b,54)
        programs=[at('<I',b,off+i*step)[0] for i in range(count)]
        assert 1 in programs and 3 not in programs and 2 not in programs
        meta=dict(format='ELF64',static=True)
    elif 'darwin' in p.name:meta=apple(b,'arm64' in p.name)
    else:
        assert b[:2]==b'MZ' and at('<H',b,at('<I',b,60)[0]+4)[0]==0x8664
        meta=dict(format='PE64')
    return dict(bytes=len(b),sha256=hashlib.sha256(b).hexdigest(),**meta)
if __name__=='__main__':
    summary={}
    for name in ['smap-win32-x64.exe','smap-darwin-arm64','smap-darwin-x64','smap-linux-x64','smap-linux-arm64']:
        summary[name]=check(HERE/'bin'/name)
        print(name,summary[name],flush=True)
    (HERE/'binaries.json').write_text(json.dumps(summary,indent=2)+'\n')
