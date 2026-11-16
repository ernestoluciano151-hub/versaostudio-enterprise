#!/usr/bin/env bash
# Endurece o SSH: só chaves, sem root, sem palavra-passe.
# Corre como root DEPOIS de confirmar, noutra janela, que `ssh deploy@<ip>` entra com a chave.
#
#   sudo bash deploy/harden-ssh.sh --confirmo-login-com-chave
#
# Não fecha a sessão actual: o sshd recarrega sem cortar ligações abertas.
set -euo pipefail

ADMIN_USER="${ADMIN_USER:-deploy}"
CONF="/etc/ssh/sshd_config.d/10-versaostudio.conf"

die() { printf '\033[1;31mERRO: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "correr como root (sudo)."
[ "${1:-}" = "--confirmo-login-com-chave" ] || die "confirmar primeiro o login de $ADMIN_USER com chave e repetir com --confirmo-login-com-chave."
[ -s "/home/$ADMIN_USER/.ssh/authorized_keys" ] || die "$ADMIN_USER não tem chaves autorizadas: ficaria sem acesso."
id -nG "$ADMIN_USER" | grep -qw sudo || die "$ADMIN_USER não está no grupo sudo."

cat > "$CONF" <<'SSHD'
# VersaoStudio Enterprise (deploy/harden-ssh.sh)
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AuthenticationMethods publickey
MaxAuthTries 3
LoginGraceTime 30
X11Forwarding no
SSHD

# Validar antes de aplicar: uma configuração inválida impediria novos logins.
if ! sshd -t; then
  rm -f "$CONF"
  die "configuração recusada pelo sshd -t; nada foi aplicado."
fi
# Confirmar os valores efectivos: o sshd usa o primeiro valor lido, e outro ficheiro em
# sshd_config.d (ex.: 50-cloud-init.conf) não pode sobrepor-se a este.
EFFECTIVE="$(sshd -T)"
for kv in "permitrootlogin no" "passwordauthentication no" "kbdinteractiveauthentication no" "pubkeyauthentication yes"; do
  printf '%s\n' "$EFFECTIVE" | grep -qx "$kv" || { rm -f "$CONF"; die "valor efectivo diferente de «$kv»; nada foi aplicado."; }
done
systemctl reload ssh
echo "SSH endurecido. Testar já NOUTRA janela: ssh $ADMIN_USER@<ip>. Se falhar, a sessão actual continua aberta para corrigir."
