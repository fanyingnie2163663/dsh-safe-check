/**
 * 安检官（dsh-safe-check）Cordis 插件入口。
 * 0 Agent 工具、100% 纯只读、不联网、不写盘、不读会话。
 * @module dsh-safe-check
 */
import { readFileSync } from 'node:fs'
import { createHostAdapter, describeError, tryGet } from './host.js'
import { createRoutes } from './routes.js'
import { createHttpHandler } from './http.js'

function readSelfVersion() {
  try {
    const parsed = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    return typeof parsed?.version === 'string' && parsed.version.trim() !== '' ? parsed.version.trim() : '0.2.0'
  } catch {
    return '0.2.0'
  }
}

export const name = 'dsh-safe-check'
export const inject = []
export const version = readSelfVersion()

const MOUNTED = new WeakMap()
const LIVE_SERVICES = ['skills', 'pluginManager', 'pluginInventory', 'loader', 'connection', 'profileContext']

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function warn(ctx, message) {
  const text = '[dsh-safe-check] ' + message
  try {
    if (ctx && typeof ctx.logger?.warn === 'function') ctx.logger.warn(text)
    else if (typeof console !== 'undefined' && typeof console.warn === 'function') console.warn(text)
  } catch {
    // 日志失败不能影响插件加载
  }
}

function adapterOptionsFrom(config) {
  const options = {}
  if (!isRecord(config)) return options
  for (const key of ['dshHome', 'agentsHome', 'profile', 'profileName', 'profilePath', 'cwd', 'dshVersion', 'env', 'skillRoots', 'hostDir']) {
    if (config[key] !== undefined) options[key] = config[key]
  }
  return options
}

function disposeOne(dispose) {
  if (typeof dispose === 'function') {
    dispose()
    return
  }
  if (!dispose || typeof dispose !== 'object') return
  if (typeof dispose.dispose === 'function') dispose.dispose()
  else if (typeof dispose.unregister === 'function') dispose.unregister()
  else if (typeof dispose.remove === 'function') dispose.remove()
}

function cleanupScope(scope, ctx) {
  if (!scope || typeof scope !== 'object') return
  const disposers = MOUNTED.get(scope)
  if (!disposers) return
  MOUNTED.delete(scope)
  const list = disposers instanceof Set ? [...disposers] : Array.isArray(disposers) ? disposers : []
  const seen = new Set()
  for (const dispose of list) {
    if (seen.has(dispose)) continue
    seen.add(dispose)
    try {
      disposeOne(dispose)
    } catch (error) {
      warn(ctx, '回收旧路由失败：' + describeError(error))
    }
  }
}

function captureLiveService(ctx, serviceName, live) {
  if (typeof ctx?.inject !== 'function') return
  try {
    ctx.inject([serviceName], (scope) => {
      try {
        const value = scope?.[serviceName]
        if (!isRecord(value) && typeof value !== 'object') return
        if (value === null) return
        live[serviceName] = value
        const release = () => {
          if (live[serviceName] === value) live[serviceName] = undefined
        }
        if (typeof scope?.effect === 'function') {
          try {
            scope.effect(() => release, 'dsh-safe-check: ' + serviceName)
            return
          } catch (error) {
            warn(ctx, '注册 ' + serviceName + ' 回收钩子失败：' + describeError(error))
          }
        }
        if (typeof scope?.on === 'function') {
          try {
            scope.on('dispose', release)
            return
          } catch (error) {
            warn(ctx, 'scope.on(dispose) 注册 ' + serviceName + ' 回收失败：' + describeError(error))
          }
        }
        if (typeof ctx?.on === 'function') {
          try {
            ctx.on('dispose', release)
          } catch (error) {
            warn(ctx, 'ctx.on(dispose) 注册 ' + serviceName + ' 回收失败：' + describeError(error))
          }
        }
      } catch (error) {
        warn(ctx, '捕获 ' + serviceName + ' 服务失败：' + describeError(error))
      }
    })
  } catch (error) {
    warn(ctx, 'ctx.inject([' + serviceName + ']) 注册失败：' + describeError(error))
  }
}

function mount(scope, parentCtx, config, live) {
  const hostScope = scope && typeof scope === 'object' ? scope : parentCtx
  const webServer = tryGet(hostScope, 'webServer') ?? tryGet(parentCtx, 'webServer')
  if (!webServer || typeof webServer.register !== 'function') {
    warn(parentCtx, 'webServer 服务不可用：只读体检路由未注册（宿主缺少 webServer 注入时仅影响面板接口）')
    return
  }
  // 热重载：同一 webServer 之前挂载过的路由先回收
  cleanupScope(webServer, parentCtx)
  cleanupScope(hostScope, parentCtx)

  const liveCtx = {
    get(serviceName) {
      const captured = live[serviceName]
      if (captured !== undefined && captured !== null) return captured
      const fromScope = tryGet(hostScope, serviceName)
      if (fromScope !== undefined && fromScope !== null) return fromScope
      return tryGet(parentCtx, serviceName)
    },
  }
  const adapter = createHostAdapter(liveCtx, adapterOptionsFrom(config))
  const routes = createRoutes({ adapter, version })
  const disposers = new Set()
  for (const route of routes) {
    try {
      const handler = createHttpHandler(liveCtx, route)
      const disposal = webServer.register({ kind: 'exact', path: route.path, auth: 'required', handler })
      if (typeof disposal === 'function') disposers.add(disposal)
      else if (disposal && typeof disposal === 'object') disposers.add(disposal)
      else if (disposal !== undefined && disposal !== null) warn(parentCtx, '路由 ' + route.path + ' 返回值无法用于回收')
    } catch (error) {
      warn(parentCtx, '注册路由 ' + route.path + ' 失败：' + describeError(error))
    }
  }
  if (disposers.size === 0) {
    warn(parentCtx, '只读体检路由全部注册失败')
    return
  }
  MOUNTED.set(webServer, disposers)
  MOUNTED.set(hostScope, disposers)
  if (typeof hostScope.effect === 'function') {
    try {
      hostScope.effect(() => () => {
        if (MOUNTED.get(hostScope) === disposers) cleanupScope(hostScope, parentCtx)
      })
    } catch (error) {
      warn(parentCtx, 'scope.effect 注册路由回收失败：' + describeError(error))
    }
  }
}

/**
 * Cordis apply：按需通过 ctx.inject(['webServer'], ...) 挂载 2 条只读 GET 路由。
 * @param {*} ctx
 * @param {object} [config]
 */
export function apply(ctx, config) {
  const live = {}
  for (const serviceName of LIVE_SERVICES) live[serviceName] = undefined
  for (const serviceName of LIVE_SERVICES) captureLiveService(ctx, serviceName, live)
  const mountScope = (scope) => {
    try {
      mount(scope, ctx, config, live)
    } catch (error) {
      warn(ctx, '挂载只读体检路由失败：' + describeError(error))
    }
  }
  try {
    if (typeof ctx?.inject === 'function') {
      if (tryGet(ctx, 'webServer') === undefined) {
        warn(ctx, 'webServer 服务暂未提供：等待宿主注入只读体检路由')
      }
      ctx.inject(['webServer'], (scope) => mountScope(scope))
    } else {
      mountScope(ctx)
    }
  } catch (error) {
    warn(ctx, 'webServer 注入失败：' + describeError(error))
  }
}
