/** Wstepne rozpoznanie rodziny dystrybucji po nazwie pliku. Pewne wykrycie (z zawartosci ISO) dojdzie w kroku 2. */
export function guessFamilyFromName(name: string): { family: string; label: string } | null {
  const n = name.toLowerCase()
  const rules: [RegExp, string, string][] = [
    [/mint/, 'ubuntu', 'Linux Mint'],
    [/pop[-_]?os/, 'ubuntu', 'Pop!_OS'],
    [/kubuntu|xubuntu|lubuntu|ubuntu/, 'ubuntu', 'Ubuntu'],
    [/debian/, 'debian', 'Debian'],
    [/manjaro/, 'arch', 'Manjaro'],
    [/endeavour/, 'arch', 'EndeavourOS'],
    [/arch/, 'arch', 'Arch Linux']
  ]
  for (const [re, family, label] of rules) if (re.test(n)) return { family, label }
  return null
}
