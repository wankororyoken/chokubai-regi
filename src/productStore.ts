import { db, getMeta, setMeta } from './db';
import type { Product } from './types';
import { uid } from './util';

/**
 * 「商品の管理」でした変更のうち、まだスプレッドシートに送っていないもの。
 * 電波がなくてもタブレットの商品マスタはすぐ書き換え、ここに貯めておいて次の同期で送る。
 * 同じ商品を何度変えても、最後の内容だけが残る。
 */
export type PendingProducts = {
  upserts: Record<string, Product>;
  deletes: string[];
};

const KEY = 'pendingProducts';
const empty = (): PendingProducts => ({ upserts: {}, deletes: [] });

export async function getPendingProducts(): Promise<PendingProducts> {
  const p = await getMeta<PendingProducts | null>(KEY, null);
  return p ? { upserts: { ...p.upserts }, deletes: [...p.deletes] } : empty();
}

export function countPending(p: PendingProducts) {
  return Object.keys(p.upserts).length + p.deletes.length;
}

/** 新しい商品のID（スプレッドシートの自動IDと同じ形） */
export const newProductId = () => 'P' + uid().replace(/-/g, '').slice(0, 8);

/** 商品の追加・変更・削除をこの端末に保存し、送信待ちに積む（通信しない） */
export async function saveProductsLocal(upserts: Product[], deletes: string[] = []) {
  await db.transaction('rw', db.products, db.meta, async () => {
    const pending = await getPendingProducts();
    for (const p of upserts) {
      const product = p.id ? p : { ...p, id: newProductId() };
      await db.products.put(product);
      pending.upserts[product.id] = product;
      pending.deletes = pending.deletes.filter((id) => id !== product.id);
    }
    for (const id of deletes) {
      await db.products.delete(id);
      delete pending.upserts[id];
      if (!pending.deletes.includes(id)) pending.deletes.push(id);
    }
    await setMeta(KEY, pending);
  });
}

/** 送り終わった分を送信待ちから外す。送信中にまた変更された商品は残す */
export async function clearSentProducts(sent: PendingProducts) {
  await db.transaction('rw', db.meta, async () => {
    const pending = await getPendingProducts();
    for (const [id, p] of Object.entries(sent.upserts)) {
      if (pending.upserts[id] && JSON.stringify(pending.upserts[id]) === JSON.stringify(p)) delete pending.upserts[id];
    }
    pending.deletes = pending.deletes.filter((id) => !sent.deletes.includes(id));
    await setMeta(KEY, pending);
  });
}

/** スプレッドシートから受け取った商品マスタに、まだ送っていない変更を重ねる */
export function applyPending(products: Product[], pending: PendingProducts): Product[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  for (const p of Object.values(pending.upserts)) byId.set(p.id, p);
  for (const id of pending.deletes) byId.delete(id);
  return [...byId.values()];
}
