import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Pool } from "pg";
import { closePool, getPool, transaction } from "../src/server/db";
import { hashPassword } from "../src/server/auth";
import { parse, passwordSchema, usernameSchema } from "../src/server/validation";

export const SEED_CATEGORIES = [
  { id: "10000000-0000-4000-8000-000000000001", name: "پیتزا", description: "از تنور تا میز شما" },
  {
    id: "10000000-0000-4000-8000-000000000002",
    name: "برگر و ساندویچ",
    description: "خوش‌طعم و دست‌ساز",
  },
  {
    id: "10000000-0000-4000-8000-000000000003",
    name: "سالاد و پیش‌غذا",
    description: "شروعی تازه و خوشمزه",
  },
  { id: "10000000-0000-4000-8000-000000000004", name: "نوشیدنی", description: "همراه خنک غذا" },
];
const photo = (id: string) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=1000&q=85`;
const items = [
  {
    name: "پیتزا پپرونی",
    category: 0,
    price: 385000,
    description: "پپرونی مخصوص، موزارلا، سس گوجهٔ خانگی و ریحان تازه",
    photo: "photo-1628840042765-356cda07504e",
    tags: ["محبوب", "تند"],
  },
  {
    name: "پیتزا مارگاریتا",
    category: 0,
    price: 315000,
    description: "موزارلای تازه، گوجه، ریحان و روغن زیتون روی خمیر ایتالیایی",
    photo: "photo-1574071318508-1cdbab80d002",
    tags: ["گیاهی"],
  },
  {
    name: "پیتزا قارچ و استیک",
    category: 0,
    price: 465000,
    description: "فیلهٔ گوساله، قارچ تازه، پنیر موزارلا و سس مخصوص نارون",
    photo: "photo-1513104890138-7c749659a591",
    tags: ["پیشنهاد سرآشپز"],
  },
  {
    name: "پیتزا سبزیجات",
    category: 0,
    price: 325000,
    description: "قارچ، فلفل دلمه‌ای، زیتون، ذرت و پنیر موزارلا",
    photo: "photo-1571407970349-bc81e7e96d47",
    tags: ["گیاهی"],
  },
  {
    name: "برگر مخصوص نارون",
    category: 1,
    price: 345000,
    description: "گوشت گوسالهٔ دست‌ساز، پنیر چدار، پیاز کاراملی و سس مخصوص",
    photo: "photo-1568901346375-23c9450c58cd",
    tags: ["محبوب"],
  },
  {
    name: "چیکن برگر",
    category: 1,
    price: 285000,
    description: "فیلهٔ مرغ سوخاری، کاهو، گوجه و سس عسل و خردل",
    photo: "photo-1606755962773-d324e0a13086",
    tags: [],
  },
  {
    name: "سالاد سزار",
    category: 2,
    price: 245000,
    description: "کاهوی تازه، مرغ گریل، نان کروتان، پارمزان و سس سزار",
    photo: "photo-1550304943-4f24f54ddde9",
    tags: ["محبوب"],
  },
  {
    name: "سالاد سبز",
    category: 2,
    price: 165000,
    description: "ترکیب سبزیجات فصل، گوجهٔ گیلاسی و سس لیمو و روغن زیتون",
    photo: "photo-1512621776951-a57141f2eefd",
    tags: ["گیاهی"],
  },
  {
    name: "سیب‌زمینی مخصوص",
    category: 2,
    price: 155000,
    description: "سیب‌زمینی طلایی با پنیر و ادویهٔ مخصوص نارون",
    photo: "photo-1573080496219-bb080dd4f877",
    tags: [],
  },
  {
    name: "نوشابه",
    category: 3,
    price: 45000,
    description: "نوشابهٔ خنک قوطی، ۳۳۰ میلی‌لیتر",
    photo: "photo-1622483767028-3f66f32aef97",
    tags: [],
  },
  {
    name: "لیموناد تازه",
    category: 3,
    price: 95000,
    description: "لیموی تازه، نعناع و یخ؛ تهیه‌شده در نارون",
    photo: "photo-1513558161293-cdaf765edfd7",
    tags: ["تازه"],
  },
  {
    name: "موهیتو",
    category: 3,
    price: 110000,
    description: "ترکیب خنک لیمو، نعناع تازه، سودا و یخ",
    photo: "photo-1544145945-f90425340c7e",
    tags: [],
  },
];
export async function seed(pool: Pool = getPool()) {
  const username = parse(usernameSchema, process.env.SEED_OWNER_USERNAME);
  const password = parse(passwordSchema, process.env.SEED_OWNER_PASSWORD);
  const displayName = process.env.SEED_OWNER_DISPLAY_NAME?.trim();
  if (!displayName || displayName.length > 100)
    throw new Error("SEED_OWNER_DISPLAY_NAME is required");
  const passwordHash = await hashPassword(password);
  await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(92841003)");
    await client.query(`INSERT INTO restaurant(singleton,name,description,address,phone)
      VALUES(true,'نارون','طعم خوب، حال خوب؛ تازه و با عشق برای شما','تهران، خیابان ولیعصر، رستوران نارون','۰۲۱-۲۲۰۰۱۰۱۰') ON CONFLICT DO NOTHING`);
    await client.query(
      `INSERT INTO staff_users(id,username,display_name,password_hash,role)
      VALUES($1,$2,$3,$4,'owner') ON CONFLICT(username) DO NOTHING`,
      [randomUUID(), username, displayName, passwordHash],
    );
    for (const [index, category] of SEED_CATEGORIES.entries()) {
      await client.query(
        "INSERT INTO categories(id,name,description,sort_order) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING",
        [category.id, category.name, category.description, index],
      );
    }
    for (const [index, item] of items.entries()) {
      const id = `20000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
      await client.query(
        `INSERT INTO menu_items(id,category_id,name,description,price,image_url,tags,sort_order)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING`,
        [
          id,
          SEED_CATEGORIES[item.category].id,
          item.name,
          item.description,
          item.price,
          photo(item.photo),
          item.tags,
          index,
        ],
      );
    }
    for (let index = 1; index <= 8; index++) {
      await client.query(
        "INSERT INTO restaurant_tables(id,name,sort_order) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [
          `30000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          `میز ${index.toLocaleString("fa-IR")}`,
          index,
        ],
      );
    }
  }, pool);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  seed()
    .then(() =>
      console.log("Restaurant seed complete; existing records and passwords were preserved."),
    )
    .catch(() => {
      console.error("Seed failed; verify migration and SEED_OWNER_* environment variables.");
      process.exitCode = 1;
    })
    .finally(closePool);
}
