f=/etc/wsl.conf
touch "$f"
if grep -Eq '^[[:space:]]*systemd[[:space:]]*=' "$f"; then
  sed -i -E 's/^[[:space:]]*systemd[[:space:]]*=.*/systemd=true/' "$f"
elif grep -q '^\[boot\]' "$f"; then
  sed -i '/^\[boot\]/a systemd=true' "$f"
else
  printf '\n[boot]\nsystemd=true\n' >> "$f"
fi
echo "Zapisano $f:"
cat "$f"
echo
echo "Teraz uruchom ponownie dystrybucję."
