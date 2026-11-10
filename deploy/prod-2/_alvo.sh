# deploy/prod-2/_alvo.sh — de onde os scripts desta pasta falam com o prod-2. É incluído pelos
# outros (". _alvo.sh"), não roda sozinho. Mesmo modelo do infra-prod-2/scripts/_alvo.sh.
#   No advotrack-prod (Vítor, root): por SSH, pelo alias prod-2 do /root/.ssh/config.
#   No próprio prod-2 (Luiz como luiz, ou root): direto, com sudo.
if [[ "$(hostname)" == prod-2 ]]; then
  NO_PROD2=1
  no_servidor() { sudo bash -c "$1"; }
  # script pela entrada padrão: dentro dele, comando que lê stdin (docker exec -i, ssh) precisa de
  # entrada própria (<<HEREDOC ou </dev/null), senão consome o resto do script
  roda_script() { sudo bash -s; }
  envia_arquivo() { sudo install -m 600 "$1" "$2"; }   # origem destino
else
  NO_PROD2=0
  no_servidor() { ssh prod-2 "$1"; }
  roda_script() { ssh prod-2 'bash -s'; }
  envia_arquivo() { ssh prod-2 "umask 077 && cat > '$2'" < "$1"; }
fi
