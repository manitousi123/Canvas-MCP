// Builds small PDF / PPTX / DOCX fixtures. Usage: node test/make-fixtures.mjs <projectDir> <outDir>  (run via `npm test`)
import { createRequire } from "node:module";
import { writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const [projectDir, outDir] = process.argv.slice(2).map((p) => resolve(p));
const require = createRequire(join(projectDir, "package.json"));
const JSZip = require("jszip");
mkdirSync(outDir, { recursive: true });

// ---------- PDF: 3 pages, page 2 has no text ----------
function makePdf(pageTexts) {
  const objs = [];
  const add = (s) => (objs.push(s), objs.length);
  const catalog = add(null), pagesObj = add(null), font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const kids = [];
  for (const lines of pageTexts) {
    const ops = lines.map((l, i) => `BT /F1 14 Tf 72 ${720 - i * 20} Td (${l}) Tj ET`).join("\n");
    const content = add(`<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 612 792] /Contents ${content} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n";
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
writeFileSync(join(outDir, "lecture.pdf"), makePdf([
  ["Week 3: Photosynthesis", "Light reactions occur in the thylakoid membrane."],
  [],
  ["The Calvin cycle fixes CO2 in the stroma."],
]));

// ---------- Scanned PDF: 7 pages, page 1 is only a red picture (no text), pages 2-7 blank ----------
function makeImagePdf(pageCount) {
  const objs = [];
  const add = (s) => (objs.push(s), objs.length);
  const catalog = add(null), pagesObj = add(null);
  const red = "\xff\x00\x00".repeat(4); // 2x2 RGB pixels
  const image = add(`<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${red.length} >>\nstream\n${red}\nendstream`);
  const kids = [];
  for (let i = 0; i < pageCount; i++) {
    const ops = i === 0 ? "q 300 0 0 300 156 246 cm /Im1 Do Q" : "";
    const content = add(`<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 612 792] /Contents ${content} 0 R /Resources << /XObject << /Im1 ${image} 0 R >> >> >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n";
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
writeFileSync(join(outDir, "scan.pdf"), makeImagePdf(7));

// ---------- PPTX: presentation order differs from file names ----------
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = (list) => `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"/>`).join("")}</Relationships>`;
const para = (text, lvl) => `<a:p>${lvl ? `<a:pPr lvl="${lvl}"/>` : ""}<a:r><a:rPr lang="en-US"/><a:t>${text}</a:t></a:r></a:p>`;
const shape = (paras, ph = "") => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="x"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:txBody><a:bodyPr/>${paras}</p:txBody></p:sp>`;
const slide = (shapes) => `<?xml version="1.0" encoding="UTF-8"?><p:sld ${NS}><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`;

const pptx = new JSZip();
pptx.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`);
pptx.file("ppt/presentation.xml", `<?xml version="1.0"?><p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId2"/><p:sldId id="258" r:id="rId4"/></p:sldIdLst></p:presentation>`);
pptx.file("ppt/_rels/presentation.xml.rels", rels([["rId2", "slide", "slides/slide1.xml"], ["rId3", "slide", "slides/slide2.xml"], ["rId4", "slide", "slides/slide3.xml"]]));
// slide2.xml is shown first.
pptx.file("ppt/slides/slide2.xml", slide(shape(para("Enzymes &amp; Kinetics") + para("Michaelis&#8211;Menten model", 1) + `<a:p><a:r><a:t>Vmax</a:t></a:r><a:br/><a:r><a:t>Km</a:t></a:r></a:p>`)));
pptx.file("ppt/slides/_rels/slide2.xml.rels", rels([["rId1", "notesSlide", "../notesSlides/notesSlide1.xml"], ["rId2", "diagramData", "../diagrams/data1.xml"]]));
pptx.file("ppt/notesSlides/notesSlide1.xml", `<?xml version="1.0"?><p:notes ${NS}><p:cSld><p:spTree>${shape(para("Slide image"), '<p:ph type="sldImg"/>')}${shape(para("Stress that Km is a concentration."), '<p:ph type="body" idx="1"/>')}${shape(para("1"), '<p:ph type="sldNum" idx="5"/>')}</p:spTree></p:cSld></p:notes>`);
pptx.file("ppt/diagrams/data1.xml", `<?xml version="1.0"?><dgm:dataModel xmlns:dgm="x" ${NS}><dgm:ptLst><dgm:pt><dgm:t>${para("SmartArt: substrate binds active site")}</dgm:t></dgm:pt></dgm:ptLst></dgm:dataModel>`);
pptx.file("ppt/slides/slide1.xml", slide(shape(para("Second slide: inhibition types") + para("Competitive", 1) + para("Raises apparent Km", 2))));
pptx.file("ppt/slides/slide3.xml", slide(""));
pptx.file("ppt/slides/_rels/slide3.xml.rels", rels([["rId1", "image", "../media/image1.png"]]));
writeFileSync(join(outDir, "slides.pptx"), await pptx.generateAsync({ type: "nodebuffer" }));

// ---------- Scanned PPTX: big picture + small logo, EMF-only slide, text-only slide ----------
const { createCanvas } = require("@napi-rs/canvas");
const solidPng = (w, h, color) => {
  const c = createCanvas(w, h);
  const ctx = c.getContext("2d");
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  return c.toBuffer("image/png");
};
const scan = new JSZip();
scan.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`);
scan.file("ppt/presentation.xml", `<?xml version="1.0"?><p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/><p:sldId id="258" r:id="rId3"/></p:sldIdLst></p:presentation>`);
scan.file("ppt/_rels/presentation.xml.rels", rels([["rId1", "slide", "slides/slide1.xml"], ["rId2", "slide", "slides/slide2.xml"], ["rId3", "slide", "slides/slide3.xml"]]));
scan.file("ppt/slides/slide1.xml", slide(""));
scan.file("ppt/slides/_rels/slide1.xml.rels", rels([["rId1", "image", "../media/logo.png"], ["rId2", "image", "../media/scan.png"]]));
scan.file("ppt/media/logo.png", solidPng(50, 50, "#00c000"));
scan.file("ppt/media/scan.png", solidPng(3000, 2000, "#0000ff"));
scan.file("ppt/slides/slide2.xml", slide(""));
scan.file("ppt/slides/_rels/slide2.xml.rels", rels([["rId1", "image", "../media/diagram.emf"]]));
scan.file("ppt/media/diagram.emf", Buffer.from("not really an EMF"));
scan.file("ppt/slides/slide3.xml", slide(shape(para("Only text on this slide"))));
writeFileSync(join(outDir, "scan.pptx"), await scan.generateAsync({ type: "nodebuffer" }));

// ---------- Image files: a course diagram, and a file that only claims to be a PNG ----------
writeFileSync(join(outDir, "diagram.png"), solidPng(2000, 1000, "#00a000"));
writeFileSync(join(outDir, "broken.png"), Buffer.from("this is not a picture"));

// ---------- DOCX ----------
const docx = new JSZip();
docx.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
docx.file("_rels/.rels", rels([["rId1", "officeDocument", "word/document.xml"]]));
const wp = (t) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;
const long = Array.from({ length: 60 }, (_, i) => wp(`Paragraph ${i + 1}: ` + "The mitochondrion is the site of oxidative phosphorylation. ".repeat(3))).join("");
docx.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${wp("Lab 2 Handout")}${long}</w:body></w:document>`);
writeFileSync(join(outDir, "handout.docx"), await docx.generateAsync({ type: "nodebuffer" }));

console.log("fixtures written to", outDir);
