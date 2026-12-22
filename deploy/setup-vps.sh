#!/usr/bin/env bash
# Installation unique du Coding Game sur un VPS (Ubuntu/Debian) derrière nginx, en HTTPS.
#   curl -fsSL https://raw.githubusercontent.com/wdemirdjian-14/coding_game/main/deploy/setup-vps.sh \
#     | sudo bash -s -- "<clé publique de déploiement ssh-ed25519 ...>"
# Variables optionnelles : DOMAIN (coding.wazzz.fr), APP_PORT (8780), APP_DIR (/opt/coding_game),
#                          DEPLOY_USER (deploy), LE_EMAIL (email Let's Encrypt)
set -euo pipefail

PUBKEY="${1:?Usage: setup-vps.sh \"ssh-ed25519 AAAA... coding-game-deploy\"}"
DOMAIN="${DOMAIN:-coding.wazzz.fr}"
APP_PORT="${APP_PORT:-8780}"
APP_DIR="${APP_DIR:-/opt/coding_game}"
DEPLOY_USER="${DEPLOY_USER:-deploy}"
REPO="https://github.com/wdemirdjian-14/coding_game.git"

say() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }
[ "$(id -u)" = 0 ] || { echo "À lancer avec sudo"; exit 1; }

say "Docker"
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sh
else
  echo "Docker déjà installé : $(docker --version)"
fi
docker compose version || { echo "docker compose (v2) manquant : apt-get install docker-compose-plugin"; exit 1; }

say "Port $APP_PORT"
if ss -ltn "( sport = :$APP_PORT )" | grep -q LISTEN && ! docker ps --format '{{.Names}}' | grep -qx coding-game; then
  echo "Le port $APP_PORT est déjà utilisé par autre chose. Relancez avec APP_PORT=<port libre> (et créez la variable GitHub APP_PORT)."
  exit 1
fi
echo "OK"

say "Utilisateur de déploiement '$DEPLOY_USER'"
id "$DEPLOY_USER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$DEPLOY_USER"
usermod -aG docker "$DEPLOY_USER"
install -d -m 700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "/home/$DEPLOY_USER/.ssh"
AUTH="/home/$DEPLOY_USER/.ssh/authorized_keys"
touch "$AUTH"
grep -qxF "$PUBKEY" "$AUTH" || echo "$PUBKEY" >> "$AUTH"
chown "$DEPLOY_USER:$DEPLOY_USER" "$AUTH" && chmod 600 "$AUTH"
echo "Clé ajoutée."

say "Code dans $APP_DIR"
if [ ! -d "$APP_DIR/.git" ]; then
  git clone "$REPO" "$APP_DIR"
fi
chown -R "$DEPLOY_USER:$DEPLOY_USER" "$APP_DIR"
echo "OK"

say "Reverse proxy pour $DOMAIN"
if command -v plesk >/dev/null 2>&1; then
  cat <<TXT
Plesk détecté : nginx est géré par Plesk, on ne le modifie pas à la main.
Dans Plesk :
  1. Sites Web & Domaines > Ajouter un sous-domaine : coding (wazzz.fr)
  2. Sur ce sous-domaine : SSL/TLS > Let's Encrypt (une fois le DNS propagé)
  3. Paramètres Apache & nginx > "Directives supplémentaires nginx" :
       location ~ ^/ {
         proxy_pass http://127.0.0.1:$APP_PORT;
         proxy_set_header Host \$host;
         proxy_set_header X-Forwarded-Proto \$scheme;
         proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
       }
     et décochez "Mode proxy" (nginx sert alors directement l'app).
TXT
else
  command -v nginx >/dev/null || apt-get install -y nginx
  CONF="/etc/nginx/sites-available/$DOMAIN"
  [ -d /etc/nginx/sites-available ] || CONF="/etc/nginx/conf.d/$DOMAIN.conf"
  cat > "$CONF" <<NGINX
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;
    client_max_body_size 10m;
    location / {
        proxy_pass http://127.0.0.1:$APP_PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
NGINX
  [ -d /etc/nginx/sites-enabled ] && ln -sf "$CONF" "/etc/nginx/sites-enabled/$DOMAIN"
  nginx -t && systemctl reload nginx
  echo "nginx configuré ($CONF)."

  say "HTTPS (Let's Encrypt)"
  command -v certbot >/dev/null || apt-get install -y certbot python3-certbot-nginx
  MYIP="$(curl -fsS4 https://api.ipify.org || true)"
  DNSIP="$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}' || true)"
  if [ -n "$DNSIP" ] && [ "$DNSIP" = "$MYIP" ]; then
    if [ -n "${LE_EMAIL:-}" ]; then MAILOPT=(-m "$LE_EMAIL" --no-eff-email); else MAILOPT=(--register-unsafely-without-email); fi
    certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect "${MAILOPT[@]}"
  else
    echo "Le DNS de $DOMAIN pointe vers '${DNSIP:-rien}' et non vers ce serveur ($MYIP)."
    echo "Quand il sera propagé (enregistrement A, en 'DNS only' si Cloudflare), lancez :"
    echo "  sudo certbot --nginx -d $DOMAIN --redirect"
  fi
fi

say "Terminé"
cat <<TXT
Il reste à pousser un tag sur GitHub pour le premier déploiement (le workflow écrit $APP_DIR/.env et lance l'app).
Secrets GitHub : VPS_HOST=$(curl -fsS4 https://api.ipify.org 2>/dev/null || echo '<IP>'), VPS_USER=$DEPLOY_USER, VPS_PORT=$(sshd -T 2>/dev/null | awk '/^port /{print $2; exit}' || echo 22)
TXT
