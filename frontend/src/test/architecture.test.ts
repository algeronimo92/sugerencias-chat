import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const src = resolve(process.cwd(), 'src')
const features = join(src, 'features')
const shared = join(src, 'shared')

function sourceFiles(directory: string): string[] {
  if (!existsSync(directory)) return []
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? sourceFiles(path) : /\.(ts|tsx)$/.test(entry.name) ? [path] : []
  })
}

function imports(source: string): string[] {
  const file = ts.createSourceFile('source.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found = new Set<string>()
  function visit(node: ts.Node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) found.add(node.moduleSpecifier.text)
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) found.add(node.argument.literal.text)
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && node.moduleReference.expression && ts.isStringLiteral(node.moduleReference.expression)) found.add(node.moduleReference.expression.text)
    if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteral(node.arguments[0]) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && node.expression.text === 'require')) found.add(node.arguments[0].text)
    ts.forEachChild(node, visit)
  }
  visit(file)
  return [...found]
}

function isInside(directory: string, target: string): boolean {
  const path = relative(directory, target)
  return path === '' || !path.startsWith('..') && !isAbsolute(path)
}

const graph = new Map(sourceFiles(src).map(path => [path, imports(readFileSync(path, 'utf8')).flatMap(specifier => {
  const target = ts.resolveModuleName(specifier, path, { moduleResolution: ts.ModuleResolutionKind.Bundler }, ts.sys).resolvedModule?.resolvedFileName
  return target && isInside(src, target) ? [resolve(target)] : []
})]))

function reaches(start: string, forbidden: (path: string) => boolean, edges = graph): string | undefined {
  const seen = new Set<string>()
  const pending = [start]
  while (pending.length) {
    const path = pending.pop()!
    if (seen.has(path)) continue
    seen.add(path)
    if (path !== start && forbidden(path)) return path
    pending.push(...edges.get(path) ?? [])
  }
}

// Las listas congeladas (KNOWN_*) solo pueden achicarse: un componente nuevo
// que pase de MAX_COMPONENT_LINES hace fallar el test. Al resolver uno, se
// quita de la lista (el test exige que no queden entradas sobrantes).

/** Capas de las features. Una feature solo depende de features de capas
 * inferiores: así no hay ciclos y queda claro quién compone a quién. Una
 * feature nueva se ubica acá antes de importarla. */
const FEATURE_LAYERS: Record<string, number> = {
  auth: 0,
  whatsapp: 1,
  catalogs: 1,
  media: 2,
  platform: 2,
  leads: 3,
  tasks: 4,
  contacts: 4,
  templates: 5,
  appointments: 5,
  ai: 5,
  automations: 6,
  calls: 6,
  chats: 7,
  dashboard: 8,
  notifications: 8,
  'issue-reports': 8,
}

const MAX_COMPONENT_LINES = 400

/** Componentes que hoy superan MAX_COMPONENT_LINES. La fase 8 los parte. */
// Donde el locale no es el de la app a propósito.
const LOCALE_EXCEPTIONS = [
  // Define APP_LOCALE.
  'shared/utils/datetime.ts',
  // Usa en-US con hourCycle h23 solo para leer día y hora con formatToParts:
  // no muestra nada, y con es-PE los nombres de día cambian de forma.
  'features/platform/businessHours.ts',
]

const KNOWN_LARGE_COMPONENTS = [
  'features/auth/components/LoginPage.tsx',
  'features/automations/components/AutomationsPage.tsx',
  'features/automations/components/MyAutomationExecutionsPage.tsx',
  'features/automations/components/flow/FlowCanvas.tsx',
  'features/chats/components/ChatThread.tsx',
  'features/chats/components/MessageBody.tsx',
  'features/chats/components/MessageBubble.tsx',
  'features/leads/components/LeadFormDialog.tsx',
]

const CONTRACT_TYPES = new Set(['ApiResponse'])

/** Features de solo modelo: tipos y reglas sin pedidos HTTP (no tienen api.ts). */
const MODEL_ONLY_FEATURES = new Set(['whatsapp'])

/** Punto de entrada de una feature para app/: su public/ o un archivo de
 * nivel superior que publica una pantalla, un diálogo o sus tipos. */
const FEATURE_ENTRY_FILE = /^(index|types|page|[a-z-]+-page|dialog)\.tsx?$/

const QUERY_KEY_CALLS = new Set(['setQueryData', 'getQueryData', 'getQueryState', 'fetchQuery', 'prefetchQuery'])

/** Donde se escriben claves de caché: los keys.ts de cada feature y la clave
 * de la sesión, que la guarda de la app lee desde shared. */
const isKeyFile = (path: string) => basename(path) === 'keys.ts' || isInside(join(src, 'shared', 'queryClient.ts'), path)

function parse(path: string) {
  return ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
}

function walkNodes(node: ts.Node, visit: (node: ts.Node) => void) {
  visit(node)
  ts.forEachChild(node, child => walkNodes(child, visit))
}

/** Llamadas `client.get/post/...` de un archivo. */
function httpCalls(path: string): ts.CallExpression[] {
  const calls: ts.CallExpression[] = []
  walkNodes(parse(path), node => {
    if (
      ts.isCallExpression(node)
      && ts.isPropertyAccessExpression(node.expression)
      && ts.isIdentifier(node.expression.expression)
      && node.expression.expression.text === 'client'
      && ['get', 'post', 'put', 'patch', 'delete'].includes(node.expression.name.text)
    ) calls.push(node)
  })
  return calls
}

const productionFiles = () => sourceFiles(src).filter(path => !isTestOrStory(path) && !path.endsWith('.d.ts'))

const isTestOrStory = (path: string) => /\.(test|stories)\.tsx?$/.test(path)

function featureOf(path: string): string | undefined {
  if (!isInside(features, path)) return undefined
  return relative(features, path).split(/[\\/]/)[0]
}

/** Grafo entre features: A -> B si algún archivo de producción de A importa
 * uno de B. */
function featureEdges(): Map<string, Set<string>> {
  const edges = new Map<string, Set<string>>()
  for (const [path, targets] of graph) {
    const owner = featureOf(path)
    if (!owner || isTestOrStory(path)) continue
    for (const target of targets) {
      const other = featureOf(target)
      if (!other || other === owner) continue
      if (!edges.has(owner)) edges.set(owner, new Set())
      edges.get(owner)!.add(other)
    }
  }
  return edges
}

describe('feature architecture', () => {
  it('parses side-effect, dynamic, type, require and re-export imports', () => {
    expect(imports("import './side'; export { x } from './bridge'; const x = import('./dynamic'); type T = import('./type').T; import y = require('./require')")).toEqual(['./side', './bridge', './dynamic', './type', './require'])
  })

  it('detects transitive dependencies through a compatibility bridge', () => {
    const edges = new Map([['shared', ['legacy']], ['legacy', ['feature']]])
    expect(reaches('shared', path => path === 'feature', edges)).toBe('feature')
  })

  it('keeps shared independent from features and application composition, transitively', () => {
    const violations = sourceFiles(shared).flatMap(path => {
      const target = reaches(path, candidate => isInside(features, candidate) || isInside(join(src, 'app'), candidate))
      return target ? [relative(src, path) + ' -> ' + relative(src, target)] : []
    })
    expect(violations).toEqual([])
  })

  it('retires global business folders instead of hiding them behind re-exports', () => {
    for (const folder of ['components', 'hooks', 'domain', 'utils', 'types', 'platform']) expect(sourceFiles(join(src, folder))).toEqual([])
  })

  it('uses explicit contracts when consuming another feature', () => {
    const violations = sourceFiles(features).flatMap(path => {
      const owner = relative(features, path).split(/[\\/]/)[0]
      return (graph.get(path) ?? []).filter(target => {
        if (isInside(join(src, 'app'), target)) return true
        if (!isInside(features, target)) return false
        const parts = relative(features, target).split(/[\\/]/)
        const ownerContract = parts.length === 2 && ['types.ts', 'page.ts', 'index.ts'].includes(parts[1])
        return parts[0] !== owner && parts[1] !== 'public' && !ownerContract
      }).map(target => relative(src, path) + ' -> ' + relative(src, target))
    })
    expect(violations).toEqual([])
  })

  it('keeps HTTP requests in feature API adapters, not hooks or components', () => {
    const violations = sourceFiles(features).filter(path => !path.endsWith('api.ts') && !path.includes('.test.')).filter(path => imports(readFileSync(path, 'utf8')).some(spec => spec.includes('shared/http/client')))
    expect(violations.map(path => relative(src, path))).toEqual([])
    for (const owner of readdirSync(features)) if (existsSync(join(features, owner, 'types.ts')) && !MODEL_ONLY_FEATURES.has(owner)) expect(existsSync(join(features, owner, 'api.ts'))).toBe(true)
  })

  it('separates application routes, layout, and providers', () => {
    expect(readFileSync(join(src, 'app/App.tsx'), 'utf8')).toContain('<AppRoutes />')
    const routes = readFileSync(join(src, 'app/routes.tsx'), 'utf8')
    expect(routes).toContain('from "./layout"')
    expect(routes).toContain('from "./providers"')
  })

  it('orders features in layers: each one depends only on lower layers', () => {
    const owners = readdirSync(features, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
    expect(owners).toEqual(Object.keys(FEATURE_LAYERS).sort())
    const violations = [...featureEdges()].flatMap(([owner, targets]) => [...targets]
      .filter(target => FEATURE_LAYERS[target] >= FEATURE_LAYERS[owner])
      .map(target => `${owner} (${FEATURE_LAYERS[owner]}) -> ${target} (${FEATURE_LAYERS[target]})`))
    expect(violations.sort()).toEqual([])
  })

  it(`keeps components under ${MAX_COMPONENT_LINES} lines`, () => {
    const large = sourceFiles(src)
      .filter(path => path.endsWith('.tsx') && !isTestOrStory(path))
      .filter(path => readFileSync(path, 'utf8').split('\n').length > MAX_COMPONENT_LINES)
      .map(path => relative(src, path).split(/[\\/]/).join('/'))
      .sort()
    expect(large).toEqual(KNOWN_LARGE_COMPONENTS)
  })

  it('formats dates and numbers with APP_LOCALE, never the browser locale', () => {
    // Con `toLocaleString()` a secas, la misma fecha salía «4/12/2026» en una
    // computadora y «12/4/2026» en otra, y la variable {{fecha_actual}} de las
    // plantillas llegaba al paciente según el navegador de quien enviaba.
    const call = /(?:\.toLocale(?:Date|Time)?String|Intl\.(?:DateTime|Number)Format)\(\s*(?!APP_LOCALE\b)([^,)]*)/g
    const found = sourceFiles(src)
      .filter(path => /\.tsx?$/.test(path) && !isTestOrStory(path) && !path.endsWith('.d.ts'))
      .map(path => relative(src, path).split(/[\\/]/).join('/'))
      .filter(path => !LOCALE_EXCEPTIONS.includes(path))
      .flatMap(path => [...readFileSync(join(src, path), 'utf8').matchAll(call)].map(match => `${path}: ${match[0]}`))
    expect(found).toEqual([])
  })

  it('names every icon-only button for screen readers', () => {
    // Un lector de pantalla lee «botón» y nada más: no hay forma de saber si
    // cierra, borra o vuelve. `title` solo no alcanza (no lo anuncian todos).
    const unnamed: string[] = []
    for (const path of sourceFiles(src).filter(file => file.endsWith('.tsx') && !isTestOrStory(file))) {
      const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
      // Un ícono: componente autocerrado que no recibe texto; también
      // `cargando ? <Loader2 /> : <Trash2 />` y `abierto && <X />`.
      const isIcon = (node: ts.Node): boolean => {
        if (ts.isJsxSelfClosingElement(node)) {
          return /^[A-Z]/.test(node.tagName.getText(file)) && !node.attributes.properties.some(attribute =>
            ts.isJsxAttribute(attribute) && ['label', 'name', 'text', 'children'].includes(attribute.name.getText(file)))
        }
        if (ts.isJsxExpression(node)) return node.expression != null && isIcon(node.expression)
        if (ts.isParenthesizedExpression(node)) return isIcon(node.expression)
        if (ts.isConditionalExpression(node)) return isIcon(node.whenTrue) && isIcon(node.whenFalse)
        if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return isIcon(node.right)
        return false
      }
      const visit = (node: ts.Node) => {
        if (ts.isJsxElement(node) && node.openingElement.tagName.getText(file) === 'button') {
          const named = node.openingElement.attributes.properties.some(attribute =>
            ts.isJsxSpreadAttribute(attribute) || ['aria-label', 'aria-labelledby'].includes(attribute.name.getText(file)))
          const content = node.children.filter(child => !(ts.isJsxText(child) && !child.getText(file).trim()))
          if (!named && content.length > 0 && content.every(isIcon)) {
            const { line } = file.getLineAndCharacterOfPosition(node.getStart(file))
            unnamed.push(`${relative(src, path).split(/[\\/]/).join('/')}:${line + 1}`)
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(file)
    }
    expect(unnamed).toEqual([])
  })

  it('reads the backend base URL only in shared/config', () => {
    const readers = productionFiles()
      .filter(path => readFileSync(path, 'utf8').includes('VITE_API_BASE_URL'))
      .map(path => relative(src, path).split(/[\\/]/).join('/'))
    expect(readers).toEqual(['shared/config.ts'])
  })

  it('sends chat messages through the single outbound command', () => {
    // Un envío del hilo es una mutación con messageKeys.sending (el tiempo
    // real no refetchea mientras haya una en vuelo); solo el comando la declara.
    const declaresSendMutation = /mutationKey: messageKeys\.sending\([^)]*\),\s*\n/
    const senders = productionFiles()
      .filter(path => declaresSendMutation.test(readFileSync(path, 'utf8')))
      .map(path => relative(src, path).split(/[\\/]/).join('/'))
    expect(senders).toEqual(['features/chats/hooks/useOutboundMessage.ts'])
  })

  it('keeps axios inside shared/http: the rest of the app sees ApiError', () => {
    const http = join(src, 'shared', 'http')
    const testSupport = join(src, 'test')
    const importers = sourceFiles(src)
      .filter(path => !isInside(http, path) && !isInside(testSupport, path))
      .filter(path => imports(readFileSync(path, 'utf8')).includes('axios'))
      .map(path => relative(src, path).split(/[\\/]/).join('/'))
    expect(importers).toEqual([])
  })

  it('exposes API adapters as plain functions with domain names', () => {
    const violations = sourceFiles(features).filter(path => path.endsWith('api.ts')).flatMap(path => parse(path).statements.flatMap(node => {
      if (!ts.isFunctionDeclaration(node) || !node.name || !node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) return []
      const name = `${relative(src, path)}: ${node.name.text}`
      const statements = node.body?.statements ?? []
      const returnsFunction = statements.length === 1 && ts.isReturnStatement(statements[0]) && !!statements[0].expression && ts.isArrowFunction(statements[0].expression)
      return [
        ...(/\d$/.test(node.name.text) ? [`${name} termina en número`] : []),
        ...(returnsFunction ? [`${name} devuelve una función`] : []),
      ]
    }))
    expect(violations).toEqual([])
  })

  it('types every HTTP response from the contract', () => {
    const violations = productionFiles().flatMap(path => httpCalls(path).flatMap(call => {
      const typeArgument = call.typeArguments?.[0]
      const contractType = typeArgument && ts.isTypeReferenceNode(typeArgument) && ts.isIdentifier(typeArgument.typeName) && CONTRACT_TYPES.has(typeArgument.typeName.text)
      return contractType ? [] : [`${relative(src, path)}: ${call.getText().slice(0, 80)}`]
    }))
    expect(violations).toEqual([])
  })

  it('writes query keys only in the keys.ts of each feature', () => {
    const violations = productionFiles().filter(path => !isKeyFile(path)).flatMap(path => {
      const found: string[] = []
      walkNodes(parse(path), node => {
        const literalKey = (
          ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && ['queryKey', 'mutationKey'].includes(node.name.text)
          && ts.isArrayLiteralExpression(node.initializer)
        ) || (
          ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && QUERY_KEY_CALLS.has(node.expression.name.text)
          && !!node.arguments[0] && ts.isArrayLiteralExpression(node.arguments[0])
        )
        if (literalKey) found.push(`${relative(src, path).split(/[\\/]/).join('/')}: ${node.getText().slice(0, 60)}`)
      })
      return found
    })
    expect(violations).toEqual([])
  })

  it('keeps realtime/ independent from features and app, transitively', () => {
    const violations = sourceFiles(join(src, 'realtime')).filter(path => !isTestOrStory(path)).flatMap(path => {
      const target = reaches(path, candidate => isInside(features, candidate) || isInside(join(src, 'app'), candidate))
      return target ? [relative(src, path) + ' -> ' + relative(src, target)] : []
    })
    expect(violations).toEqual([])
  })

  it('lets app/ reach features only through their entry points', () => {
    const violations = sourceFiles(join(src, 'app')).filter(path => !isTestOrStory(path)).flatMap(path =>
      (graph.get(path) ?? []).filter(target => {
        if (!isInside(features, target)) return false
        const parts = relative(features, target).split(/[\\/]/)
        return parts[1] !== 'public' && !(parts.length === 2 && FEATURE_ENTRY_FILE.test(parts[1]))
      }).map(target => `${relative(src, path)} -> ${relative(src, target)}`.split(/[\\/]/).join('/')),
    )
    expect([...new Set(violations)].sort()).toEqual([])
  })
})
