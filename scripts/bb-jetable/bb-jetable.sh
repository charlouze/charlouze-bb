#!/usr/bin/env bash
# Un bb jetable pour essayer le plugin sans toucher au bb en service.
# Mode d'emploi : docs/agents/bb-jetable.md
set -euo pipefail
ici="$(cd "$(dirname "$0")" && pwd)"
dossier="${BB_JETABLE_DIR:?donne un dossier à toi, par exemple /tmp/grilling-97}"
port="${BB_JETABLE_PORT:-39886}" # le port suivant sert au démon
url="http://127.0.0.1:$port"

# Parle au bb jetable, jamais à celui dont ce thread a hérité les variables BB_*.
jetable() {
  local v args=()
  while IFS= read -r v; do args+=(-u "$v"); done < <(compgen -e | grep '^BB_' || true)
  env "${args[@]}" BB_DATA_DIR="$dossier/bb" BB_SERVER_URL="$url" BB_HOST_DAEMON_PORT="$((port + 1))" "$@"
}

case "${1:-}" in
serve)
  # Un seul à la fois sur la machine : chacun prend près de 1 Go.
  exec 9>/tmp/bb-jetable.lock
  echo "attente du verrou…"; flock -w 5400 9; echo "verrou pris"
  mkdir -p "$dossier/bb"
  jetable bb-app --data-dir "$dossier/bb" --server-bind-host 127.0.0.1 \
    --server-port "$port" --host-daemon-port "$((port + 1))" --no-in-app-updates
  ;;
serie) # installe le plugin de ce dépôt et pose une série ; écrit l'adresse du thread
  jetable bb plugin build "$ici/../../plugin" >/dev/null
  jetable bb plugin install "$ici/../../plugin" --yes >/dev/null
  if [ ! -f "$dossier/projet.id" ]; then
    git init -q "$dossier/depot"
    jetable bb project create --name essai --root "$dossier/depot" --json |
      grep -oE 'proj_[a-z0-9]+' | head -1 >"$dossier/projet.id"
  fi
  projet="$(cat "$dossier/projet.id")"
  thread="$(jetable bb thread spawn --project "$projet" --provider claude-code --model claude-haiku-5-5 \
    --title essai --json --prompt-file "${2:-$ici/serie.md}" | grep -oE 'thr_[a-z0-9]+' | head -1)"
  echo "$url/projects/$projet/threads/$thread" | tee "$dossier/adresse"
  ;;
page) # page <session de navigateur> <accueil|captures> : passe par le bb en service
  { echo "const adresse = \"$(cat "$dossier/adresse")\";"; cat "$ici/$3.js"; } >"$dossier/page.js"
  bb browser-automation run "$2" --timeout 60s --json --script "$(cat "$dossier/page.js")"
  ;;
stop) # le dossier est unique : aucun autre bb n'est visé
  pkill -f -- "--data-dir $dossier/bb --server-bind-host"
  ;;
"") echo "usage : bb-jetable.sh serve | stop | serie [prompt.md] | page <session> <accueil|captures> | <commande bb…>" >&2; exit 2 ;;
*) jetable bb "$@" ;;
esac
