// Rules and request bodies come from JSON.parse. Arrays and null are distinct JSON types.
export function isJsonObject(value) {
  return Object.prototype.toString.call(value) === '[object Object]';
}
