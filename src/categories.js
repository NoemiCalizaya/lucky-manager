'use strict';

// Lógica pura de fechas y categorías ODI. Sin acceso a base de datos, por eso es fácil de probar.

const pad = (n) => String(n).padStart(2, '0');

// Devuelve { y, m, d } para una fecha 'AAAA-MM-DD' válida, o null.
function parseISODate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return { y, m, d };
}

// Fecha local de hoy en formato 'AAAA-MM-DD'.
function todayISO(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// 'registro' calcula la edad con la fecha de hoy; 'inicio_anio' la calcula el 1 de enero.
function referenceDate(mode, today) {
  if (mode === 'inicio_anio') return `${today.slice(0, 4)}-01-01`;
  return today;
}

function ageOn(birthISO, refISO) {
  const b = parseISODate(birthISO);
  const r = parseISODate(refISO);
  if (!b || !r) throw new Error('Fecha inválida al calcular la edad.');
  let age = r.y - b.y;
  if (r.m < b.m || (r.m === b.m && r.d < b.d)) age -= 1;
  return age;
}

// categories: filas de la tabla categorias (edad_min, edad_max). Devuelve la primera que coincide.
function categoryForAge(age, categories) {
  return categories.find((c) => age >= c.edad_min && age <= c.edad_max) || null;
}

function classify(birthISO, refISO, categories) {
  const age = ageOn(birthISO, refISO);
  return { age, categoria: categoryForAge(age, categories) };
}

function isValidPeriod(periodo) {
  return typeof periodo === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(periodo);
}

function currentPeriod(now = new Date()) {
  return todayISO(now).slice(0, 7);
}

function daysInMonth(periodo) {
  const [y, m] = periodo.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

module.exports = {
  pad,
  parseISODate,
  todayISO,
  referenceDate,
  ageOn,
  categoryForAge,
  classify,
  isValidPeriod,
  currentPeriod,
  daysInMonth,
};
