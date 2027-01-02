// Puts the places and medicine boxes into Home Inventory, through that app's own store and rules. Only adds what is missing.
import { cleanItem, cleanNode, newId } from "../../../apps/home-inventory/lib/model.mjs";

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * @param {any} data Home Inventory's data (changed in place)
 * @param {{ path: { name: string, kind: string, note?: string }[], things?: { name: string, qty?: number, note?: string }[] }[]} places
 * @returns {{ places: number, things: number } | { error: string }}
 */
export function addPlaces(data, places) {
  const added = { places: 0, things: 0 };
  for (const place of places ?? []) {
    let parent = null;
    for (const step of place.path) {
      let node = data.nodes.find((n) => n.parent === parent && same(n.name, step.name));
      if (!node) {
        const clean = cleanNode({ ...step, parent }, data);
        if (clean.error) return { error: clean.error };
        node = { id: newId(), ...clean.value };
        data.nodes.push(node);
        added.places++;
      }
      parent = node.id;
    }
    for (const thing of place.things ?? []) {
      if (data.items.some((i) => i.node === parent && same(i.name, thing.name))) continue;
      const clean = cleanItem({ ...thing, node: parent, qty: Math.max(1, Math.round(thing.qty ?? 1)), tags: ["medicine cabinet"] }, data);
      if (clean.error) return { error: clean.error };
      data.items.push({ id: newId(), ...clean.value });
      added.things++;
    }
  }
  return added;
}
