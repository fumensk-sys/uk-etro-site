// Штатная русская страница 404 для rewrite из proxy.ts: pathname /404 заставляет
// Next.js отдать ответ со статусом 404, а браузер сохраняет исходный адрес.
export { default } from "../not-found"
