#!/usr/bin/env node
/**
 * build-pack.mjs — Crea un modpack v2 (formatVersion 2) listo para publicar.
 *
 * El pack v2 SOLO lleva contenido creativo: mods/, config/, resourcepacks/, etc.
 * NO lleva libraries/ ni assets/ (el launcher los resuelve del mcVersion al instalar)
 * y NO lleva el jar de fabric-loader (el launcher lo baja solo si viene loaderVersion).
 *
 * Uso:
 *   node scripts/build-pack.mjs <carpeta-fuente> --mc <version> --name <nombre>
 *       [--id <slug>] [--loader <version>] [--no-loader] [--version <ver-pack>]
 *       [--description <texto>] [--icon <url>] [--banner <url>] [--out <dir>]
 *   node scripts/build-pack.mjs --list-loaders --mc <version>
 *       (lista los fabric loaders disponibles para ese Minecraft y sale)
 *
 * Ejemplo:
 *   node scripts/build-pack.mjs C:\Users\andre\Desktop\Server --mc 1.21.1 --name "Hc Extremo"
 *
 * Salida (en <out>/<id>_release/):
 *   <id>.zip          — pack a subir como asset del release de GitHub
 *   manifest.json     — manifest final (con sha256/fileSize reales), a subir junto al zip
 *   El código de la release (tag/version) es el que se comparte: el launcher lo usa
 *   en "Añadir por código".
 */

import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'

const MOJANG_MANIFEST = 'https://launchermeta.mojang.com/mc/game/version_manifest_v2.json'
const FABRIC_LOADER_META = (mc) => `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mc)}`
const FABRIC_MAVEN_LOADER = (ver) => `https://maven.fabricmc.net/net/fabricmc/fabric-loader/${ver}/fabric-loader-${ver}.jar`

function log(msg) {
  console.log(`[build-pack] ${msg}`)
}

function fail(msg) {
  console.error(`[build-pack] ERROR: ${msg}`)
  process.exit(1)
}

function parseArgs(argv) {
  const args = { source: null, mc: null, name: null, id: null, loader: 'fabric', noLoader: false, version: '1.0.0', description: '', icon: '', banner: '', listLoaders: false, out: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    switch (a) {
      case '--mc': args.mc = argv[++i]; break
      case '--name': args.name = argv[++i]; break
      case '--id': args.id = argv[++i]; break
      case '--loader': args.loader = argv[++i]; break
      case '--no-loader': args.noLoader = true; break
      case '--version': args.version = argv[++i]; break
      case '--description': args.description = argv[++i]; break
      case '--icon': args.icon = argv[++i]; break
      case '--banner': args.banner = argv[++i]; break
      case '--list-loaders': args.listLoaders = true; break
      case '--out': args.out = argv[++i]; break
      case '--help':
      case '-h':
        log('Uso: node scripts/build-pack.mjs <carpeta-fuente> --mc <version> --name <nombre> [--id <slug>] [--loader <version>] [--no-loader] [--version <ver-pack>] [--description <texto>] [--icon <url>] [--banner <url>] [--out <dir>]')
        log('     node scripts/build-pack.mjs --list-loaders --mc <version>')
        process.exit(0)
      default:
        if (a.startsWith('-')) fail(`Opción desconocida: ${a}`)
        args.source = a
    }
  }
  return args
}

async function fetchJson(url, what) {
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`No se pudo obtener ${what} (HTTP ${res.status}): ${url}`)
  return res.json()
}

/** Fallback por mapeo para versiones sin javaVersion.component en el JSON (pre-1.17). */
function javaMajorFromMcVersion(mc) {
  const [major, minor, patch] = mc.split('.').map((s) => Number.parseInt(s, 10))
  if (major > 1 || (major === 1 && minor >= 26)) return 25 // 26.1+ / 1.26+
  if (major === 1 && minor >= 21) return 21                // 1.21.x (hasta 1.21.11)
  if (major === 1 && minor === 20) return (patch ?? 0) >= 5 ? 21 : 17 // 1.20.5+ → 21
  if (major === 1 && minor >= 18) return 17                // 1.18–1.20.4
  if (major === 1 && minor === 17) return 16               // 1.17/1.17.1
  return 8                                                 // 1.8–1.16.5 y legacy
}

async function resolveJavaVersion(mc) {
  const manifest = await fetchJson(MOJANG_MANIFEST, 'el manifest de versiones de Mojang')
  const entry = manifest.versions?.find((v) => v.id === mc)
  if (!entry) throw new Error(`Minecraft ${mc} no existe en el manifest de Mojang.`)
  const vj = await fetchJson(entry.url, `el JSON de la versión ${mc}`)
  const raw = vj.javaVersion?.component
  if (raw !== undefined && raw !== null && raw !== '') {
    const parsed = Number.parseInt(String(raw), 10)
    if (!Number.isNaN(parsed) && parsed > 0) return parsed
  }
  return javaMajorFromMcVersion(mc)
}

async function resolveFabricLoader(mc) {
  const list = await fetchJson(FABRIC_LOADER_META(mc), `los loaders Fabric compatibles con ${mc}`)
  const stable = list.find((e) => e.loader?.stable === true)
  if (!stable?.loader?.version) throw new Error(`No hay loader Fabric estable para Minecraft ${mc}.`)
  return stable.loader.version
}

function slugify(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

function isExcluded(filename, outRel) {
  const norm = filename.split('\\').join('/')
  const base = norm.split('/').pop()?.toLowerCase() ?? ''
  const insideOut =
    outRel && !outRel.startsWith('..') && (norm === outRel || norm.startsWith(outRel + '/'))
  return (
    base === 'manifest.json' ||
    base === '.manifest-staged.json' ||
    /^fabric-loader-.*\.jar$/.test(base) ||
    insideOut
  )
}

async function main() {
  const args = parseArgs(process.argv.slice(2))

  // 0) --list-loaders: elegir el fabric loader propio antes de construir
  if (args.listLoaders) {
    if (!args.mc) fail('--list-loaders requiere --mc <version>')
    log(`Loaders Fabric compatibles con Minecraft ${args.mc} (usa --loader <version>):`)
    const list = await fetchJson(FABRIC_LOADER_META(args.mc), `los loaders Fabric compatibles con ${args.mc}`)
    let count = 0
    for (const e of list) {
      const ver = e.loader?.version
      if (!ver) continue
      count++
      const stable = e.loader.stable === true ? 'estable' : 'intermedio'
      console.log(`  ${ver}  (${stable})`)
    }
    if (count === 0) fail(`No hay loaders Fabric para Minecraft ${args.mc}.`)
    log(`Total: ${count} versiones. Ejemplo: node scripts/build-pack.mjs <carpeta> --mc ${args.mc} --name "X" --loader ${list.find((e) => e.loader?.version)?.loader?.version ?? ''}`)
    process.exit(0)
  }

  if (!args.source || !args.mc || !args.name) {
    fail('Faltan argumentos obligatorios: <carpeta-fuente> --mc <version> --name <nombre>')
  }
  if (!existsSync(args.source)) fail(`La carpeta fuente no existe: ${args.source}`)
  if (args.loader === 'none') args.noLoader = true

  const id = args.id || slugify(args.name)
  const zipName = `${id}.zip`
  const outDir = path.resolve(args.out || path.join(path.dirname(args.source), `${id}_release`))
  const zipPath = path.join(outDir, zipName)
  const manifestPath = path.join(outDir, 'manifest.json')

  log(`Pack: ${args.name} (id: ${id}) — Minecraft ${args.mc}`)

  // 1) javaVersion derivada del JSON de Mojang (no se tipea a mano)
  const javaVersion = await resolveJavaVersion(args.mc)
  log(`javaVersion derivada: ${javaVersion} (del JSON de Mojang de ${args.mc})`)

  // 2) Fabric loader: version explícita o la última estable para este mc
  let loader = null
  let loaderVersion = null
  if (!args.noLoader) {
    loader = 'fabric'
    loaderVersion = args.loader && args.loader !== 'fabric' ? args.loader : await resolveFabricLoader(args.mc)
    log(`Fabric loader: ${loaderVersion} (el launcher lo descargará solo al instalar)`)
  } else {
    log('Sin loader (pack vanilla)')
  }

  // 3) Manifest con sha256/fileSize en placeholder — el zip no puede auto-referenciarse
  const manifest = {
    id,
    name: args.name,
    version: args.version,
    mcVersion: args.mc,
    mainClass: 'net.minecraft.client.main.Main',
    javaVersion,
    minMemory: 4096,
    assetsDir: 'assets',
    icon: args.icon,
    ...(args.banner ? { banner: args.banner } : {}),
    description: args.description,
    fileSize: 0,
    sha256: '',
    zipName,
    formatVersion: 2,
    ...(loader ? { loader, loaderVersion } : {})
  }

  const stagedManifest = path.join(outDir, '.manifest-staged.json')
  mkdirSync(outDir, { recursive: true })
  writeFileSync(stagedManifest, JSON.stringify(manifest, null, 2), 'utf8')

  // 4) Zip: carpeta fuente (sin manifest.json viejo, fabric-loader-*.jar ni el propio out) + manifest nuevo
  const outRel = path.relative(args.source, outDir).split(path.sep).join('/')
  log(`Comprimiendo ${args.source} -> ${zipPath} ...`)
  const zip = new AdmZip()
  zip.addLocalFolder(args.source, '', (filename) => !isExcluded(filename, outRel))
  zip.addLocalFile(stagedManifest, '', 'manifest.json')
  zip.writeZip(zipPath)
  rmSync(stagedManifest, { force: true })

  // 5) sha256 + fileSize reales del zip
  const hash = createHash('sha256')
  const size = await new Promise((resolve, reject) => {
    const stream = createReadStream(zipPath)
    let bytes = 0
    stream.on('data', (c) => { hash.update(c); bytes += c.length })
    stream.on('end', () => resolve(bytes))
    stream.on('error', reject)
  })
  manifest.sha256 = hash.digest('hex').toUpperCase()
  manifest.fileSize = size

  // 6) Manifest final (release) con los valores reales — se sube junto al zip
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')

  log('')
  log('LISTO:')
  log(`  Zip:        ${zipPath} (${(size / 1024 / 1024).toFixed(1)} MB)`)
  log(`  Manifest:   ${manifestPath}`)
  log(`  SHA-256:    ${manifest.sha256}`)
  log('')
  log('Cómo publicar:')
  log(`  1) Creá un release en GitHub con TAG/versión = el código que compartís (ej: 5.2).`)
  log(`  2) Subí ${zipName} y manifest.json como assets del release.`)
  log(`  3) Compartí el código: el launcher "Añadir por código" resuelve el resto solo.`)
  log('')
  if (args.icon || args.banner) log('  Icono/banner: URL directa (https) guardada en el manifest; el launcher la muestra en el sidebar, la tarjeta y MIS instancias.')
  log('Contenido del zip (v2): solo mods/config/recursos — SIN libraries/, SIN assets/, SIN fabric-loader.jar')
}

main().catch((err) => {
  fail(err instanceof Error ? err.message : String(err))
})
