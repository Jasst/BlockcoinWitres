import re
path='static/style.css'
text=open(path,encoding='utf-8',errors='ignore').read().splitlines()
keys=['.page-header','.page-container','.profile-card','.glass-card','.groups-grid','.group-card','.contact-card','.calls-list','.wallet','.balance-card','.mining-card','.auth-card','.auth-container','.list-item','.modal-body .input','.filter-tabs','.filter-tab','.qr-','.mnemonic-','.security-tips','.detail-']
for i,l in enumerate(text,1):
    ll=l.strip()
    for k in keys:
        if ll.startswith(k) or ll.startswith('body.light-theme '+k):
            print(f'{i}:{l[:180]}')
            break
