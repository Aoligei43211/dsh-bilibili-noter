/**
 * 契约自检：不启动 DSH，用 mock ctx 跑一遍 apply()，并按 @deepseek-ai/dsh-tools 的规则校验每个工具定义。
 *
 * 这条用例的由来：曾把 output 只写成裸 JSON Schema，导致宿主启动即崩（加载期异常是 fatal）。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CONSTRAINT_KEYWORDS = new Set(['type', 'oneOf', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const'])
const ANNOTATION_KEYWORDS = new Set(['description', 'title', 'default', 'examples'])
const SCHEMA_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'])
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isScalar = (value) => value === null || ['string', 'number', 'boolean'].includes(typeof value)

let failures = 0
function check(name, ok, extra = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' :: ' + extra : ''}`)
  if (!ok) failures += 1
}

function assertSupportedSchema(schema, path = '$', violations = []) {
  if (schema === true || schema === false) return violations
  if (!isPlainObject(schema)) {
    violations.push(`${path}: 必须是对象`)
    return violations
  }
  const keys = Object.keys(schema)
  if (!keys.length) return violations
  const constraintKeys = keys.filter((key) => CONSTRAINT_KEYWORDS.has(key))
  for (const key of keys) {
    if (!CONSTRAINT_KEYWORDS.has(key) && !ANNOTATION_KEYWORDS.has(key)) violations.push(`${path}.${key}: 不支持的关键字`)
  }
  if (!constraintKeys.length) return violations
  if (schema.oneOf !== undefined) {
    if (!Array.isArray(schema.oneOf) || schema.oneOf.length !== 2) violations.push(`${path}.oneOf: 必须是两个分支`)
    else schema.oneOf.forEach((sub, index) => assertSupportedSchema(sub, `${path}.oneOf[${index}]`, violations))
    return violations
  }
  if (schema.type !== undefined && !SCHEMA_TYPES.has(schema.type)) violations.push(`${path}.type: 非法类型`)
  if (schema.properties !== undefined) {
    if (!isPlainObject(schema.properties)) violations.push(`${path}.properties: 必须是对象`)
    else for (const [key, sub] of Object.entries(schema.properties)) assertSupportedSchema(sub, `${path}.properties.${key}`, violations)
  }
  if (schema.required !== undefined && (!Array.isArray(schema.required) || schema.required.some((key) => typeof key !== 'string'))) {
    violations.push(`${path}.required: 必须是字符串数组`)
  }
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean') {
    violations.push(`${path}.additionalProperties: 只支持布尔值`)
  }
  if (schema.items !== undefined) assertSupportedSchema(schema.items, `${path}.items`, violations)
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.every(isScalar))) violations.push(`${path}.enum`)
  return violations
}

function validateTool(definition) {
  const name = definition?.name
  if (typeof name !== 'string' || !name.trim()) throw new TypeError('tool 必须有 name')
  if (typeof definition.description !== 'string' || !definition.description.trim()) throw new TypeError(`tool "${name}" 必须有 description`)
  const output = definition.output
  if (
    output === undefined ||
    typeof output !== 'object' ||
    typeof output.render !== 'function' ||
    (output.presentationMeta !== undefined && typeof output.presentationMeta !== 'function')
  ) {
    throw new TypeError(`tool "${name}" must declare output { schema, render, presentationMeta? }`)
  }
  if (typeof definition.execute !== 'function') throw new TypeError(`tool "${name}" 必须有 execute`)
  const violations = assertSupportedSchema(output.schema, `tool "${name}".output.schema`)
  if (definition.parameters !== undefined) assertSupportedSchema(definition.parameters, `tool "${name}".parameters`, violations)
  if (violations.length) throw new TypeError(`unsupported JSON schema: ${violations.join('; ')}`)
  return true
}

const tmp = mkdtempSync(join(tmpdir(), 'dsh-bilibili-noter-contract-'))
process.env.DSH_HOME = tmp

const registered = new Map()
const disposers = []

const ctx = {
  effect(fn, label) {
    const dispose = fn()
    disposers.push({ label, dispose })
    return dispose
  },
  get() {
    return undefined
  },
  logger: { info() {}, warn() {}, error() {} },
  tools: {
    register(definition) {
      validateTool(definition)
      if (registered.has(definition.name)) throw new Error(`duplicate tool ${definition.name}`)
      registered.set(definition.name, definition)
      return () => registered.delete(definition.name)
    }
  }
}

async function main() {
  // 负向：裸 output 必须被判非法（复现历史上那次崩溃的条件）
  let caught = false
  try {
    validateTool({
      name: 'probe_bare',
      description: 'probe',
      parameters: { type: 'object', properties: {} },
      output: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
      execute: () => ({ ok: true })
    })
  } catch (error) {
    caught = /must declare output/.test(String(error?.message || error))
  }
  check('裸 output 判定为非法', caught)

  const { apply } = await import('../index.js')
  await apply(ctx, { noteDir: join(tmp, 'notes') })

  check('apply() 不抛异常', true)
  check('注册 2 个工具', registered.size === 2, [...registered.keys()].join(','))
  check('有 bilibili_noter_make', registered.has('bilibili_noter_make'))
  check('有 bilibili_noter_status', registered.has('bilibili_noter_status'))
  check('make 工具必填 bvid', Array.isArray(registered.get('bilibili_noter_make')?.parameters?.required))

  const status = await registered.get('bilibili_noter_status').execute({}, {})
  check('status 返回 busy=false', status.busy === false, JSON.stringify(status.message).slice(0, 40))

  const empty = await registered.get('bilibili_noter_make').execute({ bvid: '' }, {})
  check('make 空参数直接拒绝', empty.ok === false)

  for (const { dispose } of disposers.reverse()) {
    if (typeof dispose === 'function') dispose()
  }
  check('卸载后工具全部注销', registered.size === 0, `${registered.size} 剩余`)
}

main()
  .catch((error) => {
    failures += 1
    console.error('FATAL', error?.stack || error)
  })
  .finally(() => {
    try {
      rmSync(tmp, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
    console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILED'}`)
    process.exitCode = failures === 0 ? 0 : 1
  })
