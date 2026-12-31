#!/usr/bin/env node
// CLI del agente contable (aislado). Uso: node contable/cli.js <actualizar|recalcular|informe|narrar|cobertura|validar|validar-real> [SIMBOLO] [--opciones]
import { actualizar, recalcular } from './src/actualizar.js';
import { leerJson, leerInforme, guardarInforme, listarInformes, escribirIndice, DIR_POR_DEFECTO } from './src/almacen.js';
import { validarInforme } from './src/informe.js';
import { verificarInforme, resumenValidacion, aMarkdown } from './src/validacion.js';
import { generarShadow, leerShadow, listarShadow } from './shadow/ejecutar.js';
import { validarShadow, textoShadow } from './shadow/shadow.js';
import { generarSenales, listarSenales, leerSenales } from './integracion/ejecutar.js';
import { validarSenales } from './integracion/senales.js';
import { construirRegistro, validarRegistro, escribirRegistro, purgarExcluidos, aMarkdown as coberturaMd } from './src/cobertura.js';
import fs from 'node:fs';
import path from 'node:path';
import { narrar } from './src/narrador/index.js';
import { elegirProveedor } from './src/narrador/proveedores.js';

const [, , cmd, ...resto] = process.argv;
const pos = resto.filter((a) => !a.startsWith('--'));
const opt = Object.fromEntries(resto.filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
const dir = opt.dir || DIR_POR_DEFECTO;

async function main() {
  if (cmd === 'actualizar') {
    const r = await actualizar({ dir, dirEstado: opt.estado || process.env.CONTABLE_ESTADO || null, simbolos: pos.length ? pos : null, forzar: Boolean(opt.forzar), maxEmpresas: opt.max ? Number(opt.max) : Infinity, presupuestoMs: opt.minutos ? Number(opt.minutos) * 60e3 : 20 * 60e3, log: (m) => console.log(m) });
    console.log(JSON.stringify({ ...r, errores: r.errores.length }));
    if (opt.narrar) await narrarTodos(Number(process.env.CONTABLE_NARRAR_MAX || 10));
  } else if (cmd === 'recalcular') console.log(JSON.stringify(recalcular({ dir })));
  else if (cmd === 'informe') { const i = leerInforme(pos[0], dir); if (!i) throw new Error('sin informe para ' + pos[0]); console.log(JSON.stringify(i, null, 2)); }
  else if (cmd === 'narrar') {
    const i = leerInforme(pos[0], dir); if (!i) throw new Error('sin informe para ' + pos[0]);
    i.interpretacion = await narrar(i, { proveedor: elegirProveedor(opt.proveedor) }); guardarInforme(i, dir); escribirIndice(dir);
    console.log(JSON.stringify(i.interpretacion, null, 2));
  } else if (cmd === 'cobertura') {
    const l = listarInformes(dir); const por = {};
    for (const i of l) { const k = `${i.empresa.mercado}/${i.fuentes.sec ? 'sec' : 'yahoo'}/${i.calidadDatos.nivel}`; por[k] = (por[k] ?? 0) + 1; }
    console.log(JSON.stringify({ informes: l.length, porMercadoFuenteNivel: por }, null, 2));
  } else if (cmd === 'validar') {
    let mal = 0; for (const i of listarInformes(dir)) { const v = validarInforme(i); if (!v.ok) { mal++; console.log(i.empresa.simbolo, v.errores.slice(0, 3)); } }
    console.log(mal ? `${mal} informe(s) no válidos` : 'todos los informes son válidos'); process.exitCode = mal ? 1 : 0;
  } else if (cmd === 'shadow') {
    // node contable/cli.js shadow [SIM...] [--estado=<carpeta con site/analyses.json>]  → escribe SOLO en <dir>/shadow/ (modo experimental; no influye en decisiones)
    const r = generarShadow({ dir, dirEstado: opt.estado || process.env.CONTABLE_ESTADO || null, simbolos: pos, log: (m) => console.log(m) });
    console.log(JSON.stringify(r));
    process.exitCode = r.estado === 'sin_original' || r.estado === 'vacio' ? 2 : r.errores.length ? 1 : 0;
  } else if (cmd === 'validar-shadow') {
    let mal = 0; const l = listarShadow(dir);
    for (const d of l) { const v = validarShadow(d); if (!v.ok) { mal++; console.log(d.simbolo, v.errores.slice(0, 3)); } }
    console.log(mal ? `${mal} documento(s) shadow no válidos` : `todos los documentos shadow son válidos (${l.length})`); process.exitCode = mal ? 1 : 0;
  } else if (cmd === 'shadow-comparar') {
    const d = pos[0] && leerShadow(pos[0], dir); if (!d) { console.log('No hay documento shadow para ese símbolo.'); process.exitCode = 2; } else console.log(textoShadow(d));
  } else if (cmd === 'senales') {
    // node contable/cli.js senales [SIM...]  → escribe SOLO en <dir>/integracion/ (lo lee el agente bursátil; fail-closed)
    const r = generarSenales({ dir, simbolos: pos, log: (m) => console.log(m) });
    console.log(JSON.stringify(r));
    process.exitCode = r.estado === 'vacio' ? 2 : r.errores.length ? 1 : 0;
  } else if (cmd === 'validar-senales') {
    let mal = 0; const l = listarSenales(dir);
    for (const d of l) { const v = validarSenales(d); if (!v.ok) { mal++; console.log(d.simbolo, v.errores.slice(0, 3)); } }
    console.log(mal ? `${mal} documento(s) de señales no válidos` : `todas las señales son válidas (${l.length})`); process.exitCode = mal ? 1 : l.length ? 0 : 2;
  } else if (cmd === 'senales-ver') {
    const d = pos[0] && leerSenales(pos[0], dir); if (!d) { console.log('No hay señales para ese símbolo.'); process.exitCode = 2; } else console.log(JSON.stringify(d, null, 2));
  } else if (cmd === 'validar-real') {
    // node contable/cli.js validar-real [SIM...] [--ref=referencias.json] [--md=salida.md]   (usa los informes ya generados en --dir)
    const refs = opt.ref ? JSON.parse(fs.readFileSync(opt.ref, 'utf8')) : null;
    const lista = (pos.length ? pos.map((s) => leerInforme(s, dir)).filter(Boolean) : listarInformes(dir)).map((i) => verificarInforme(i, { refs }));
    const r = resumenValidacion(lista); const md = aMarkdown(lista);
    if (opt.md) fs.writeFileSync(opt.md, md); else console.log(md);
    const faltan = pos.filter((s) => !lista.some((v) => v.simbolo === s));
    // un informe que el propio contrato rechaza («informe no válido») es un ERROR DE DATOS, no un fallo de descarga: bloquea
    const ult = leerJson(path.join(dir, 'ultima-ejecucion.json'));
    const invalidos = (ult?.errores ?? []).filter((e) => (!pos.length || pos.includes(e.simbolo)) && /^informe no válido/.test(e.error));
    for (const e of invalidos) r.bloqueantes.push(`${e.simbolo}: informe-valido (INFORME NO VÁLIDO) — ${e.error.slice(0, 300)}`);
    const faltanInfra = faltan.filter((s) => !invalidos.some((e) => e.simbolo === s));
    console.log(`\nResumen: ${r.empresas} empresa(s), ${r.chequeos} chequeos: ${r.bloqueantes.length} BLOQUEANTE(S), ${r.avisos.length} aviso(s), ${r.limitaciones.length} limitación(es) conocida(s)`);
    r.bloqueantes.forEach((x) => console.log(' ✗ BLOQUEANTE ' + x)); r.avisos.forEach((x) => console.log(' ! aviso ' + x)); r.limitaciones.forEach((x) => console.log(' · limitación ' + x));
    if (faltanInfra.length) console.log(`::warning title=sin informe (infraestructura)::No hay informe de ${faltanInfra.join(', ')}: fallo de descarga, no de datos`);
    // salida 1 = errores de datos que bloquean la publicación; 2 = fallo de infraestructura (faltan informes), no concluyente; 0 = sin bloqueantes
    process.exitCode = r.bloqueantes.length ? 1 : faltanInfra.length ? 2 : 0;
  } else if (cmd === 'cobertura-registro') {
    // node contable/cli.js cobertura-registro [--dir=]  → purga el IBEX 35 y escribe <dir>/cobertura/registro.json e INFORME.md (solo lee los datos contables)
    const purgados = purgarExcluidos(dir);
    const reg = construirRegistro({ dir }); escribirRegistro(reg, dir);
    if (opt.md) console.log(coberturaMd(reg)); else console.log(JSON.stringify({ purgadosIBEX: purgados, ...reg.resumen }, null, 1));
  } else if (cmd === 'validar-cobertura') {
    const f = path.join(dir, 'cobertura', 'registro.json'); const reg = leerJson(f);
    if (!reg) { console.log('No existe el registro de cobertura: ejecute cobertura-registro'); process.exitCode = 2; }
    else { const e = validarRegistro(reg); e.slice(0, 40).forEach((x) => console.log(' ✗', x)); console.log(e.length ? `${e.length} error(es) de cobertura` : `registro de cobertura correcto (${reg.entradas.length} entradas)`); process.exitCode = e.length ? 1 : 0; }
  } else { console.log('Uso: node contable/cli.js <actualizar|recalcular|informe SIM|narrar SIM|cobertura|validar|validar-real|shadow|validar-shadow|shadow-comparar SIM|senales|validar-senales|senales-ver SIM> [--dir= --estado= --forzar --max=N --minutos=N --narrar]'); process.exitCode = cmd ? 2 : 0; }
}
async function narrarTodos(max) {
  const prov = elegirProveedor(); if (!prov?.disponible()) return console.log('Narrador IA no disponible: se mantienen los informes por reglas.');
  let n = 0;
  for (const i of listarInformes(dir)) {
    if (n >= max) break;
    if (i.interpretacion?.hashCalculos === i.hashCalculos && i.interpretacion.origen === 'ia') continue;
    i.interpretacion = await narrar(i, { proveedor: prov }); guardarInforme(i, dir); n++;
  }
  escribirIndice(dir); console.log(`Narrados con IA: ${n}`);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
