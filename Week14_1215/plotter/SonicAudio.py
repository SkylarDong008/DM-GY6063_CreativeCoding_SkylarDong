import os, re, subprocess, json, select, time, threading
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import numpy as np
root=Path(__file__).resolve().parent
# Page opened at http://127.0.0.1:18745/ . Other versions: /Plotter_V05_7a.html
DEFAULT='Plotter_V05_7b.html'
lock=threading.Lock()
window=np.hanning(4096)
freq=np.fft.rfftfreq(4096,1/48000)
bands=[(freq>=a)&(freq<=b) for a,b in [(40,180),(250,2000),(2000,8000)]]
def features(samples):
    power=abs(np.fft.rfft(samples*window))**2*2/(4096*(np.sum(window**2)))
    return (10*np.log10(np.array([np.sum(samples**2)/4096]+[power[b].sum() for b in bands])+1e-10)).round(2).tolist()
class Page(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.headers.get('Host')!='127.0.0.1:18745':return self.send_error(403)
        name=DEFAULT if self.path=='/' else self.path[1:]
        if re.fullmatch(r'Plotter_V[\w]+\.html',name):
            page=root/name
            if not page.is_file():return self.send_error(404)
            self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8')
            self.send_header('X-Frame-Options','DENY');self.end_headers()
            self.wfile.write(page.read_bytes());return
        if self.path!='/levels' or self.headers.get('Sec-Fetch-Site')!='same-origin':return self.send_error(403)
        if not lock.acquire(False):return self.send_error(409)
        try:
            self.send_response(200);self.send_header('Content-Type','text/event-stream')
            self.send_header('Cache-Control','no-store');self.end_headers()
            with subprocess.Popen([str(root/'.sonic-audio')],stdout=subprocess.PIPE,stderr=subprocess.PIPE) as p:
                try:
                    buf=bytearray(16384);last=time.monotonic()
                    while True:
                        result=None
                        if select.select([p.stdout],[],[],.2)[0]:
                            data=os.read(p.stdout.fileno(),65536)
                            if not data:break
                            buf.extend(data);del buf[:-16384]
                            if time.monotonic()-last<.035:continue
                            last=time.monotonic()
                            result=features(np.frombuffer(bytes(buf),dtype='<f4'))
                        self.wfile.write(('data: '+json.dumps(result)+'\n\n').encode());self.wfile.flush()
                    self.wfile.write(('data: '+json.dumps(p.stderr.read().decode()[-300:])+'\n\n').encode())
                finally:p.kill()
        except (BrokenPipeError,ConnectionResetError):pass
        finally:lock.release()
if __name__=='__main__':
    ThreadingHTTPServer(('127.0.0.1',18745),Page).serve_forever()
