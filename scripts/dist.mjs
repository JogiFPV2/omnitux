// Buduje exe do nowego folderu: dist\<wersja>-build-<numer>\
// Numer kompilacji rosnie o 1 przy kazdym uruchomieniu i jest zapisany w build-number.json.
import { execSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const counterFile = 'build-number.json'
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const last = existsSync(counterFile) ? JSON.parse(readFileSync(counterFile, 'utf8')).build ?? 0 : 0
const build = last + 1
const folder = `dist/${pkg.version}-build-${String(build).padStart(3, '0')}`

console.log(`\nKompilacja ${build} -> ${folder}\n`)
execSync('npx electron-vite build', { stdio: 'inherit' })
execSync(`npx electron-builder --win -c.directories.output="${folder}" -c.buildVersion=${pkg.version}.${build}`, { stdio: 'inherit' })

// Numer zapisujemy dopiero po udanej budowie.
writeFileSync(counterFile, JSON.stringify({ build }, null, 2) + '\n')
console.log(`\nGotowe: ${folder}\n`)
