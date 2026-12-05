// Znajduje teksty do tlumaczenia (babel). Uzycie: node extract.js plik... -> JSON
const M = '/home/claude/omnitux/node_modules/'
const parser = require(M + '@babel/parser')
const traverse = require(M + '@babel/traverse').default
const fs = require('fs')
const SKIP_ATTR = new Set(['className', 'key', 'type', 'variant', 'size', 'tone', 'href', 'id', 'src', 'viewBox', 'd', 'fill', 'stroke', 'strokeLinecap', 'strokeLinejoin', 'role', 'autoComplete', 'inputMode', 'name', 'value', 'mode', 'side', 'align', 'resetKey', 'style'])
const SKIP_CALL = /^(cn|t|tr|useToast|log|console\.\w+|localStorage\.\w+|ipcRenderer\.\w+|require|RegExp|setPage|onNavigate|invoke|querySelector)$/
const isText0 = (s) => {
  const x = s.trim()
  return /\p{L}/u.test(x) && (/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ„…]/.test(x) || (/\s/.test(x) && /^[\p{Lu}(0-9]/u.test(x)) || /^\p{Lu}\p{Ll}{2,}[.:…!?]?$/u.test(x))
}
const isText = (s) => { const x = s.trim(); return /[a-ząćęłńóśźż]{2,}/.test(x) && !/^[a-z0-9_.:/@-]+$/.test(x) && !/^[a-z]+(-[a-z0-9]+)+$/.test(x) }
const out = []
for (const file of process.argv.slice(2)) {
  const src = fs.readFileSync(file, 'utf8')
  const ast = parser.parse(src, { sourceType: 'module', plugins: ['typescript', 'jsx'] })
  const ctx = (path) => {
    let p = path
    while ((p = p.parentPath)) {
      const n = p.node
      if (p.isImportDeclaration() || p.isExportNamedDeclaration() && n.source || p.isTaggedTemplateExpression()) return 'skip'
      if (p.isTSType && p.isTSType() || p.isTSLiteralType()) return 'skip'
      if (p.isJSXAttribute()) return SKIP_ATTR.has(n.name.name) ? 'skip' : 'attr'
      if (p.isCallExpression() || p.isNewExpression()) {
        const c = src.slice(n.callee.start, n.callee.end)
        if (SKIP_CALL.test(c) || SKIP_CALL.test(c.split('.').pop())) return 'skip'
      }
      if (p.isObjectProperty() && p.node.key === path.node) return 'skip'
      if (p.isBinaryExpression() && /^(===|!==|==|!=)$/.test(n.operator)) return 'skip'
      if (p.isSwitchCase()) return 'skip'
      if (p.isMemberExpression() && n.property === path.node) return 'skip'
      if (p.isStatement() || p.isProgram()) break
    }
    return 'code'
  }
  traverse(ast, {
    JSXText(path) {
      const t = path.node.value.replace(/\s+/g, ' ').trim()
      if (/\p{L}/u.test(t)) out.push({ file, line: path.node.loc.start.line, kind: 'jsx', text: t, start: path.node.start, end: path.node.end })
    },
    StringLiteral(path) {
      if (!isText(path.node.value)) return
      const c = ctx(path)
      if (c !== 'skip') out.push({ file, line: path.node.loc.start.line, kind: c, text: path.node.value, start: path.node.start, end: path.node.end })
    },
    TemplateLiteral(path) {
      const q = path.node.quasis.map((x) => x.value.cooked).join(' {} ')
      if (!isText(q)) return
      const c = ctx(path)
      if (c !== 'skip') { out.push({ file, line: path.node.loc.start.line, kind: c + '-tpl', text: src.slice(path.node.start, path.node.end), start: path.node.start, end: path.node.end }); path.skip() }
    }
  })
}
console.log(JSON.stringify(out, null, 1))
