// MARK: - Project settings for the contract tools
//
// Every value that belongs to one project (backends, hosts, Swagger files, public endpoints, file
// locations, capture settings) lives in docs/tools/contract.config.mjs, never in the scripts. This module
// loads that file, checks it, fills the defaults and exports the result as `config`. Start from
// contract.config.example.mjs when installing the tools in a new project.
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// MARK: - Locations
export const toolsDir = dirname(fileURLToPath(import.meta.url))
export const root = join(toolsDir, '..', '..')
export const CONFIG_FILE = 'contract.config.mjs'

export const fromRoot = (relativePath) => join(root, relativePath)

// MARK: - Helpers
const snake = (text) => text.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()
const isText = (value) => typeof value === 'string' && value.trim() !== ''

function isHttpUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

// MARK: - Validation and defaults
export function normalizeConfig(raw) {
  const problems = []
  const need = (condition, message) => {
    if (!condition) problems.push(message)
  }

  need(raw && typeof raw === 'object', 'the file must `export default` an object')
  const input = raw && typeof raw === 'object' ? raw : {}

  need(
    isText(input.name),
    '`name` (the product name shown in the header and the Postman collection) is required',
  )
  const name = isText(input.name) ? input.name.trim() : 'API'
  const fileBase = isText(input.fileBase)
    ? input.fileBase.trim()
    : name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'api'
  need(
    /^[A-Za-z0-9._-]+$/.test(fileBase),
    '`fileBase` may only contain letters, digits, dot, dash and underscore',
  )

  const paths = {
    contract: 'docs/api-contract.md',
    html: 'docs/api-contract.html',
    screens: 'docs/assets/screens',
    icon: 'docs/assets/app-icon.png',
    ...(input.paths || {}),
  }

  need(
    Array.isArray(input.services) && input.services.length > 0,
    '`services` must list at least one backend',
  )
  const rawServices = Array.isArray(input.services) ? input.services : []
  const keys = new Set()
  const groupOwner = new Map()
  const services = rawServices.map((service, index) => {
    const where = `services[${index}]`
    need(
      service && /^[A-Za-z][A-Za-z0-9]*$/.test(service.key || ''),
      `${where}.key must be letters and digits, starting with a letter`,
    )
    need(!keys.has(service?.key), `${where}.key "${service?.key}" is used twice`)
    keys.add(service?.key)
    need(isText(service?.label), `${where}.label is required`)
    need(isHttpUrl(service?.baseUrl), `${where}.baseUrl must be an http(s) URL`)
    const groups = service?.groups || []
    need(
      Array.isArray(groups) && groups.every((group) => /^[A-Z]$/.test(group)),
      `${where}.groups must be capital letters, one per endpoint group`,
    )
    for (const group of Array.isArray(groups) ? groups : []) {
      need(
        !groupOwner.has(group),
        `group ${group} belongs to both "${groupOwner.get(group)}" and "${service?.key}"`,
      )
      groupOwner.set(group, service?.key)
    }
    if (service?.pathRewrite) {
      need(
        isText(service.pathRewrite.from) && typeof service.pathRewrite.to === 'string',
        `${where}.pathRewrite needs from (a RegExp source) and to`,
      )
      try {
        new RegExp(service.pathRewrite.from)
      } catch {
        need(false, `${where}.pathRewrite.from is not a valid RegExp source`)
      }
    }
    return { ...service, groups: Array.isArray(groups) ? groups : [] }
  })

  const defaults = services.filter((service) => service.groups.length === 0)
  need(
    !services.length || defaults.length === 1,
    'exactly one service must have no `groups`: it serves every endpoint group not listed elsewhere',
  )
  const defaultService = defaults[0] || services[0]

  const filled = services.map((service) => {
    const isDefault = service === defaultService
    const baseVariable =
      service.baseVariable || (isDefault ? 'base_url' : `${snake(service.key)}_base_url`)
    const tokenVariable =
      service.tokenVariable || (isDefault ? 'access_token' : `${snake(service.key)}_token`)
    return {
      key: service.key,
      label: service.label,
      baseUrl: service.baseUrl,
      swagger: service.swagger || '',
      groups: service.groups,
      pathRewrite: service.pathRewrite || null,
      baseVariable,
      tokenVariable,
      tokenPlaceholder: service.tokenPlaceholder || `<${tokenVariable}>`,
      isDefault,
    }
  })

  const publicEndpoints = input.publicEndpoints || []
  need(
    Array.isArray(publicEndpoints) && publicEndpoints.every((id) => /^[A-Z]\d+$/.test(id)),
    '`publicEndpoints` must be endpoint IDs such as "A1"',
  )

  const capture = {
    appUrl: 'http://127.0.0.1:5173',
    tokenPrefix: 'demo-token',
    localStorage: {},
    ...(input.capture || {}),
  }

  if (problems.length) {
    throw new Error(`${CONFIG_FILE} has problems:\n- ${problems.join('\n- ')}`)
  }
  return {
    name,
    fileBase,
    paths,
    services: filled,
    defaultService: filled.find((service) => service.isDefault),
    publicEndpoints,
    capture,
  }
}

export function serviceOf(settings, endpointId) {
  return (
    settings.services.find((service) => service.groups.includes(endpointId[0])) ||
    settings.defaultService
  )
}

// MARK: - Load
const file = join(toolsDir, CONFIG_FILE)
if (!existsSync(file)) {
  throw new Error(
    `${file} not found. Copy contract.config.example.mjs to ${CONFIG_FILE} and fill in the project's values (see TOOLING.md).`,
  )
}
export const config = normalizeConfig((await import(pathToFileURL(file).href)).default)
