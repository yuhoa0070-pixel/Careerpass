// Regenerates sitemap.xml from the school and career ids in app.js.  Run: node tools/gen-sitemap.js
const fs = require("fs");
const src = fs.readFileSync(__dirname + "/../app.js", "utf8");
function ids(startMarker) {
  const a = src.indexOf(startMarker);
  if (a < 0) throw new Error("marker not found: " + startMarker);
  const end = src.indexOf("\n];", a);
  return [...new Set([...src.slice(a, end).matchAll(/\{\s*"?id"?:"([^"]+)"/g)].map(m => m[1]))];
}
const schools = ids("const schoolsData");
const careers = ids("const careersList");
const base = "https://www.treyvisai.com";
const today = new Date().toISOString().slice(0, 10);
const pages = [["/", "1.0", "daily"], ["/schools", "0.9", "daily"], ["/careers", "0.9", "daily"], ["/bacii", "0.8", "weekly"],
  ["/cost", "0.8", "weekly"], ["/scholarship", "0.8", "weekly"], ["/news", "0.7", "daily"], ["/facts", "0.6", "weekly"], ["/terms", "0.3", "monthly"]];
const entry = (p, pr, cf) => `  <url>\n    <loc>${base}${p}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${cf}</changefreq>\n    <priority>${pr}</priority>\n  </url>`;
const out = [...pages.map(([p, pr, cf]) => entry(p, pr, cf)),
  ...schools.map(i => entry("/school/" + encodeURIComponent(i), "0.7", "monthly")),
  ...careers.map(i => entry("/career/" + encodeURIComponent(i), "0.7", "monthly"))];
fs.writeFileSync(__dirname + "/../sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${out.join("\n")}\n</urlset>\n`);
console.log(`schools=${schools.length} careers=${careers.length} total=${out.length}`);
