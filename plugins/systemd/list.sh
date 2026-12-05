# Lista uslug systemd jako JSON (jeden obiekt na linie).
if [ "$(ps -p 1 -o comm= 2>/dev/null)" != "systemd" ]; then
  echo "systemd nie działa w tej dystrybucji. Użyj akcji „Włącz systemd”, potem „Uruchom ponownie dystrybucję”." >&2
  exit 3
fi
ALL=""
[ "$OMNITUX_SET_SCOPE" = "all" ] && ALL="--all"
{
  systemctl list-unit-files --type=service --no-legend --no-pager 2>/dev/null | awk '{print "F", $1, $2}'
  systemctl list-units --type=service $ALL --no-legend --plain --no-pager 2>/dev/null | awk '{print "U", $0}'
} | awk -v q="$OMNITUX_SET_FILTER" '
function esc(x) { gsub(/\\/, "\\\\", x); gsub(/"/, "\\\"", x); gsub(/\t/, " ", x); return x }
$1 == "F" { en[$2] = $3; next }
$1 == "U" {
  u = $2; a = $4; s = $5; d = ""
  for (i = 6; i <= NF; i++) d = d (i > 6 ? " " : "") $i
  if (q != "" && index(tolower(u " " d), tolower(q)) == 0) next
  e = (u in en) ? en[u] : ""
  printf "{\"unit\":\"%s\",\"state\":\"%s\",\"active\":\"%s\",\"enabled\":\"%s\",\"description\":\"%s\"}\n", esc(u), s, a, e, esc(d)
}'
