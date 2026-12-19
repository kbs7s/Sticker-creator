#!/usr/bin/env python3
"""Build kids-quiz/اختر-الصورة.html: the whole game in ONE html file (styles, code, pictures, fonts, icon inlined).
Copy that file to any phone, tablet or computer and open it in a browser: no internet and no installation needed.
Run after changing any file in kids-quiz/:  python3 tools/build-kids-single.py"""
import os, re, base64
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'kids-quiz')
os.chdir(root)
read = lambda f: open(f, encoding='utf-8').read()
b64 = lambda f: base64.b64encode(open(f, 'rb').read()).decode()

css = read('style.css')
css = re.sub(r'url\((fonts/[^)]+\.woff2)\)', lambda m: f"url(data:font/woff2;base64,{b64(m.group(1))})", css)
icon = 'data:image/png;base64,' + b64('icons/icon-192.png')
html = read('index.html')
html = re.sub(r'<link rel="manifest"[^>]*>\n', '', html)
html = html.replace('href="icons/icon-192.png"', f'href="{icon}"').replace('href="icons/apple-touch-icon.png"', f'href="{icon}"')
html = html.replace('<link rel="stylesheet" href="style.css">', '<style>\n' + css + '\n</style>')
# Inline scripts; "</" inside them must not close the <script> tag early.
safe = lambda js: js.replace('</script', '<\\/script')
html = html.replace('<script src="pictures.js"></script>', '<script>\n' + safe(read('pictures.js')) + '\n</script>')
html = html.replace('<script src="content.js"></script>', '<script>\n' + safe(read('content.js')) + '\n</script>')
html = html.replace('<script src="app.js"></script>', '<script>\n' + safe(read('app.js')) + '\n</script>')
out = 'اختر-الصورة.html'
open(out, 'w', encoding='utf-8').write(html)
print(out, os.path.getsize(out) // 1024, 'KB')
