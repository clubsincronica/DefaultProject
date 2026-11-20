#!/usr/bin/env python3
"""Envía un correo vía SMTP de Gmail (cuenta en credentials/gmail.json).

Uso:
  python scripts/enviar-email.py --para "dest@x.com" --asunto "Hola" --cuerpo "Texto"
  python scripts/enviar-email.py --para "dest@x.com" --asunto "Hola" < cuerpo-largo.txt
  python scripts/enviar-email.py --para "dest@x.com" --asunto "Hola" --cuerpo-html-archivo briefing.html
  python scripts/enviar-email.py ... --adjunto ruta/archivo.zip   (se puede repetir)

Credenciales (gitignored): credentials/gmail.json -> {"user": "...", "app_password": "..."}
"""

import argparse
import json
import mimetypes
import re
import smtplib
import sys
from email.message import EmailMessage
from html import unescape as html_unescape
from pathlib import Path

# Forzar UTF-8 en salida por si la consola usa cp1252
try:
    sys.stdout.reconfigure(encoding='utf-8')
except AttributeError:
    pass  # Python < 3.7

ROOT = Path(__file__).resolve().parent.parent
CREDS = ROOT / "credentials" / "gmail.json"
SMTP_HOST = "smtp.gmail.com"
SMTP_PORT = 587
SMTP_TIMEOUT = 60
FIRMA = "Ozzy"  # regla global: TODO correo se firma como Ozzy (AGENTS.md)
FIRMA_HTML = "<p>— Ozzy</p>"  # firma para cuerpos HTML


def cargar_credenciales():
    if not CREDS.exists():
        sys.exit(
            f"Falta {CREDS} ({{\"user\": \"...\", \"app_password\": \"...\"}}). "
            "Generá la contraseña de aplicación en https://myaccount.google.com/apppasswords"
        )
    try:
        creds = json.loads(CREDS.read_text(encoding="utf-8"))
        user = creds["user"]
        password = creds["app_password"].replace(" ", "")
    except (json.JSONDecodeError, KeyError) as e:
        sys.exit(f"{CREDS} inválido: {e}")
    if not user or not password:
        sys.exit(f"{CREDS} vacío (user/app_password requeridos).")
    return user, password


def enviar(para, asunto, cuerpo, user, password, adjuntos=None, html=None):
    msg = EmailMessage()
    msg["From"] = user
    msg["To"] = para
    msg["Subject"] = asunto
    msg.set_content(cuerpo)
    if html:
        # multipart/alternative: texto plano + HTML (los clientes muestran el HTML)
        msg.add_alternative(html, subtype="html")
    for ruta in adjuntos or []:
        p = Path(ruta)
        if not p.is_file():
            sys.exit(f"Adjunto no encontrado: {p}")
        tipo, _ = mimetypes.guess_type(p.name)
        if tipo and "/" in tipo:
            maintype, subtype = tipo.split("/", 1)
        else:
            maintype, subtype = "application", "octet-stream"
        msg.add_attachment(p.read_bytes(), maintype=maintype, subtype=subtype, filename=p.name)
    try:
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=SMTP_TIMEOUT) as s:
            s.starttls()
            s.login(user, password)
            s.send_message(msg)
    except smtplib.SMTPAuthenticationError:
        sys.exit("Error de autenticación: revisá user/app_password en credentials/gmail.json")
    except (smtplib.SMTPException, OSError) as e:
        sys.exit(f"Error de envío SMTP: {e}")


def firmar(cuerpo):
    if FIRMA in cuerpo:
        return cuerpo
    return cuerpo.rstrip() + f"\n\n{FIRMA}\n"


def firmar_html(html):
    """Agrega la firma Ozzy a un cuerpo HTML (antes de </body>).

    Ojo: el HTML del briefing ya contiene "Ozzy" en titulo/footer, por eso
    se busca la firma explicita "— Ozzy" y no solo la palabra.
    """
    if "— Ozzy" in html:
        return html
    pie = f"\n{FIRMA_HTML}\n"
    idx = html.rfind("</body>")
    if idx != -1:
        return html[:idx] + pie + html[idx:]
    return html.rstrip() + pie


def html_a_texto(html):
    """Extrae un texto plano aproximado del HTML (parte text/plain)."""
    t = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", html)
    t = re.sub(r"(?i)<br\s*/?>", "\n", t)
    t = re.sub(r"(?i)</(p|div|li|h[1-6]|tr|td|th)>", "\n", t)
    t = re.sub(r"<[^>]+>", " ", t)
    t = html_unescape(t)
    t = re.sub(r"[ \t\u00a0]+", " ", t)
    t = re.sub(r" ?\n ?", "\n", t)
    t = re.sub(r"\n{3,}", "\n\n", t)
    return t.strip()


def main():
    p = argparse.ArgumentParser(description="Envía un correo con Gmail (SMTP).")
    p.add_argument("--para", required=True, help="Destinatario (email)")
    p.add_argument("--asunto", required=True, help="Asunto del correo")
    cuerpo = p.add_mutually_exclusive_group()
    cuerpo.add_argument("--cuerpo", default=None, help="Cuerpo (si se omite, se lee de stdin)")
    cuerpo.add_argument("--cuerpo-html-archivo", default=None,
                        help="Archivo HTML a usar como cuerpo (multipart alternative)")
    p.add_argument("--adjunto", action="append", default=None,
                   help="Archivo a adjuntar (se puede repetir)")
    args = p.parse_args()

    html_body = None
    if args.cuerpo_html_archivo:
        ruta_html = Path(args.cuerpo_html_archivo)
        if not ruta_html.is_file():
            sys.exit(f"Archivo HTML no encontrado: {ruta_html}")
        html_body = firmar_html(ruta_html.read_text(encoding="utf-8"))
        cuerpo_txt = html_a_texto(html_body)
    else:
        cuerpo_txt = firmar(args.cuerpo if args.cuerpo is not None else sys.stdin.read())
    if not cuerpo_txt.strip():
        sys.exit("El cuerpo está vacío (usá --cuerpo o pasá texto por stdin).")

    user, password = cargar_credenciales()
    enviar(args.para, args.asunto, cuerpo_txt, user, password,
           adjuntos=args.adjunto, html=html_body)
    adj = f" + {len(args.adjunto)} adjunto(s)" if args.adjunto else ""
    print(f"OK: correo enviado a {args.para} (asunto: {args.asunto}){adj}")


if __name__ == "__main__":
    main()
