/**
 * Ember Hook -- implemented on top of Pengu Loader's official RCP API
 *
 * How it works:
 *   1. Every Ember component in the client gets its Ember instance via getEmber()
 *      from the `rcp-fe-ember-libs` module
 *   2. Pengu Loader provides context.rcp.postInit(name, cb), letting plugins grab the
 *      module's api after it has initialized
 *   3. Hijack api.getEmber: when the client calls it, also hijack Component.extend on the
 *      returned Ember instance
 *   4. Whenever the client creates a component class via
 *      Ember.Component.extend({ classNames: ['xxx'], ... }), we check whether classNames
 *      matches a registered rule; if so:
 *        - override members with a Mixin (properties, computed getters, methods)
 *        - or wrap specific methods
 *
 * window.Ember is completely sealed off, so we can't get the Ember object from there.
 * Going through RCP is the elegant way.
 */

import { logger } from '@/index'

/** Minimal model of Ember.Component (the actual runtime object is Ember; only the parts we use are typed here) */
type EmberComponentClass = {
  extend: (...mixins: unknown[]) => EmberComponentClass
  proto: () => Record<string, unknown>
}

type EmberNamespace = {
  Component: EmberComponentClass
  [key: string]: unknown
}

/** Method wrapper: wraps a call to the original function; you can alter args or the return value */
export type MethodWrap = {
  /** Instance method name (exists on the Component prototype) */
  name: string
  /**
   * Replacement body. The first parameter is a function that calls the original method,
   * the second is the original args array. Call the original with `original(...args)`,
   * or pass your own modified args.
   */
  replacement: (this: unknown, original: (...args: unknown[]) => unknown, args: unknown[]) => unknown
}

/** Mixin factory: returns an object that will be merged in by Component.extend(...) */
export type MixinFactory = (Ember: EmberNamespace, extendArgs: unknown[]) => Record<string, unknown>

/**
 * Matcher -- rule matcher, supports three forms:
 *   - string: exactly matches components whose classNames array contains this name
 *     (most common, unambiguous)
 *   - '*': matches all components (use with care; walks every extend call)
 *   - (extendArgs) => boolean: custom predicate; extendArgs is the full argument list
 *     passed to Component.extend(...). Typical use: check whether an incoming mixin
 *     object contains a certain field
 */
export type Matcher = string | ((extendArgs: unknown[]) => boolean)

/** Rule definition */
export type EmberRule = {
  /** Name used for logging/deduplication */
  name: string
  /** Match condition -- supports a classNames string / '*' / custom function */
  matcher: Matcher
  /** Optional: Mixin factory that overrides/appends members */
  mixin?: MixinFactory
  /** Optional: wrap methods on the prototype */
  wraps?: MethodWrap[]
}

// ========== Internal state ==========

const rules: EmberRule[] = []
let installed = false

/** Prevents the same function from being wrapped twice */
const WRAPPED_MARK = Symbol('SonaEmberWrapped')

/** Prevents the same component prototype from being processed twice by the same rule */
const APPLIED_RULES_KEY = '__sonaAppliedRules'

// ========== Core utilities ==========

/**
 * Wraps a method on an object so that `replacement` receives `(original, args)`;
 * it can call the original and change args or the return value. Idempotent (marked with a Symbol).
 */
function wrapMethod(
  target: Record<string | symbol, unknown>,
  name: string,
  replacement: MethodWrap['replacement'],
): boolean {
  const fn = target[name]
  if (typeof fn !== 'function') return false

  // Skip if this name was already wrapped by us (marker kept per target)
  const wrappedSet = (target[WRAPPED_MARK] as Set<string> | undefined) ?? new Set<string>()
  if (wrappedSet.has(name)) return false

  const original = fn as (...args: unknown[]) => unknown
  target[name] = function (this: unknown, ...args: unknown[]) {
    const caller = (...callArgs: unknown[]) => original.apply(this, callArgs)
    return replacement.call(this, caller, args)
  }

  wrappedSet.add(name)
  target[WRAPPED_MARK] = wrappedSet
  return true
}

/**
 * Extracts classNames from the args passed to Ember.Component.extend(...args).
 * Typical client usage: Component.extend(MixinA, MixinB, { classNames: ['foo-bar'], ... })
 */
function extractClassNames(args: unknown[]): string[] {
  const collected: string[] = []
  for (const a of args) {
    if (a && typeof a === 'object') {
      const cn = (a as { classNames?: unknown }).classNames
      if (Array.isArray(cn)) {
        for (const c of cn) {
          if (typeof c === 'string') collected.push(c)
        }
      }
    }
  }
  return collected
}

/**
 * Applies a single rule to the class `klass` returned by extend.
 * Note: Ember's `.extend(mixin)` returns a new subclass, so klass must be updated in a chain.
 */
function applyRuleToClass(
  Ember: EmberNamespace,
  klass: EmberComponentClass,
  extendArgs: unknown[],
  rule: EmberRule,
): EmberComponentClass {
  let cur = klass

  // 1. Mixin overrides
  if (rule.mixin) {
    try {
      const mixinObj = rule.mixin(Ember, extendArgs)
      cur = cur.extend(mixinObj)
      logger.info('[EmberHook] mixin applied: %s', rule.name)
    } catch (e) {
      logger.warn('[EmberHook] mixin failed: %s, %o', rule.name, e)
    }
  }

  // 2. wraps method hijacks
  if (rule.wraps?.length) {
    try {
      const proto = cur.proto() as Record<string | symbol, unknown>

      // Per-proto dedup: a given proto + rule is processed only once
      const applied = (proto[APPLIED_RULES_KEY] as Set<string> | undefined) ?? new Set<string>()
      if (!applied.has(rule.name)) {
        for (const w of rule.wraps) {
          if (wrapMethod(proto, w.name, w.replacement)) {
            logger.info('[EmberHook] wrap applied: %s.%s', rule.name, w.name)
          }
        }
        applied.add(rule.name)
        proto[APPLIED_RULES_KEY] = applied
      }
    } catch (e) {
      logger.warn('[EmberHook] wraps failed: %s, %o', rule.name, e)
    }
  }

  return cur
}

/** Hijacks Ember.Component.extend so rules are matched whenever a component class is created */
function hookComponentExtend(Ember: EmberNamespace) {
  const Component = Ember.Component
  if (!Component || typeof Component.extend !== 'function') {
    logger.warn('[EmberHook] Ember.Component.extend does not exist, giving up')
    return
  }

  const target = Component as unknown as Record<string | symbol, unknown>
  if (target[WRAPPED_MARK]) {
    //logger.info('[EmberHook] Component.extend already wrapped, skipping')
    return
  }

  const originalExtend = Component.extend.bind(Component)
  Component.extend = function (this: unknown, ...args: unknown[]): EmberComponentClass {
    // First call the original extend to get the base klass
    let klass = originalExtend(...args) as EmberComponentClass

    // Match rules
    if (rules.length > 0) {
      // Compute classNames lazily -- only extract when a string matcher rule actually exists
      let classNamesCache: string[] | null = null
      const getClassNames = () => {
        if (classNamesCache === null) classNamesCache = extractClassNames(args)
        return classNamesCache
      }

      for (const rule of rules) {
        const m = rule.matcher
        let matched = false

        if (typeof m === 'function') {
          // Function matcher: custom predicate
          try {
            matched = m(args)
          } catch (e) {
            logger.warn('[EmberHook] matcher function threw (%s): %o', rule.name, e)
            matched = false
          }
        } else if (m === '*') {
          // Wildcard: match all components
          matched = true
        } else {
          // String: exact match against classNames
          matched = getClassNames().includes(m)
        }

        if (matched) {
          klass = applyRuleToClass(Ember, klass, args, rule)
        }
      }
    }

    return klass
  } as EmberComponentClass['extend']

  target[WRAPPED_MARK] = true
  logger.info('[EmberHook] ✅ Ember.Component.extend hijacked (current rule count: %d)', rules.length)
}

// ========== Public API ==========

/**
 * Call during the init(context) stage. It must run before the client scripts initialize,
 * so it can only be executed in Sona's init(), not in load().
 */
export function installEmberHook(context: PenguContext) {
  if (installed) {
    logger.warn('[EmberHook] installEmberHook has already been called, ignoring')
    return
  }
  installed = true

  logger.info('[EmberHook] registering rcp-fe-ember-libs postInit...')

  // blocking=true is crucial!
  //   - false (default): only catches "future init events"; registering after a Pengu HMR/reload misses the window
  //   - true: if rcp-fe-ember-libs already initialized, immediately re-run once with the cached api;
  //           and the target module waits for the callback to finish, ensuring the hijack window isn't skipped
  context.rcp.postInit('rcp-fe-ember-libs', (api: unknown) => {
    const emberLibs = api as { getEmber?: (...a: unknown[]) => Promise<EmberNamespace> }
    if (!emberLibs || typeof emberLibs.getEmber !== 'function') {
      logger.warn('[EmberHook] rcp-fe-ember-libs has no getEmber, giving up')
      return
    }

    // Hijack getEmber: when the client calls it to get Ember, insert our extend hijack in between
    const target = emberLibs as unknown as Record<string | symbol, unknown>
    if (target[WRAPPED_MARK]) {
      logger.info('[EmberHook] getEmber already hijacked, skipping')
      return
    }

    const originalGetEmber = emberLibs.getEmber.bind(emberLibs)
    emberLibs.getEmber = function (this: unknown, ...args: unknown[]): Promise<EmberNamespace> {
      const p = originalGetEmber(...args)
      return Promise.resolve(p).then((Ember: EmberNamespace) => {
        try {
          hookComponentExtend(Ember)
        } catch (e) {
          logger.warn('[EmberHook] hookComponentExtend threw: %o', e)
        }
        return Ember
      })
    }
    target[WRAPPED_MARK] = true

    logger.info('[EmberHook] 🎯 Hijacked rcp-fe-ember-libs.getEmber, waiting for the client to call it...')
  }, true)
}

/**
 * Registers an Ember component rule.
 * Can be called at any time:
 *   - If extend hasn't run yet, it will match automatically when it later fires
 *   - If extend has already run (the component is already created), the rule has no effect
 *     on "already existing classes", but still applies to "components of the same kind
 *     created in the future" (Ember rebuilds components on route changes)
 */
export function registerEmberRule(rule: EmberRule) {
  // Simple dedup
  const i = rules.findIndex((r) => r.name === rule.name)
  if (i >= 0) {
    rules[i] = rule
    logger.info('[EmberHook] updated rule: %s', rule.name)
  } else {
    rules.push(rule)
    const matcherDesc = typeof rule.matcher === 'function' ? '<function>' : rule.matcher
    logger.info('[EmberHook] added rule: %s (matcher=%s), %d total', rule.name, matcherDesc, rules.length)
  }
}

/** For debugging: number of currently registered rules */
export function getEmberRulesCount() {
  return rules.length
}
