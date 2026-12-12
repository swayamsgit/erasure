from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
import copy, sys

SRC = '/tmp/tmpl.pptx'
OUT = '/downloads/shots/deck/erasure-code-relay-5.0.pptx'
import os
os.makedirs('/downloads/shots/deck', exist_ok=True)

prs = Presentation(SRC)

def set_box(shape, blocks, size=15, lead=1.25):
    """blocks: list of (text, bold, indent_level, space_before)"""
    tf = shape.text_frame
    tf.word_wrap = True
    # clear
    for p in list(tf.paragraphs)[1:]:
        p._p.getparent().remove(p._p)
    first = True
    for text, bold, level, before in blocks:
        p = tf.paragraphs[0] if first else tf.add_paragraph()
        first = False
        p.level = level
        p.space_before = Pt(before)
        p.space_after = Pt(4)
        p.line_spacing = lead
        run = p.add_run()
        run.text = text
        run.font.size = Pt(size if level == 0 else size - 1)
        run.font.bold = bold

def find(slide, name):
    for sh in slide.shapes:
        if sh.name == name:
            return sh
    raise KeyError(name)

S = prs.slides

# ---------- slide 1: title ----------
s1 = S[0]
find(s1, 'Idea title').text_frame.paragraphs[0].runs[0].text = 'Erasure'
for shape_name, label, value in [
    ('TEAM NAME (REGISTERED) field', 'TEAM NAME (REGISTERED)', 'Code Pe Chai'),
    ('DOMAIN field', 'DOMAIN', 'Web 2'),
    ('TRACK field', 'TRACK', 'Agentic AI & Automation'),
]:
    box = find(s1, shape_name)
    tf = box.text_frame
    p0 = tf.paragraphs[0]
    p0.runs[0].text = label
    p1 = tf.paragraphs[1] if len(tf.paragraphs) > 1 else tf.add_paragraph()
    if p1.runs:
        p1.runs[0].text = value
    else:
        r = p1.add_run(); r.text = value
    if label.startswith('TEAM'):
        for run in p1.runs:
            run.font.bold = True

# ---------- slide 2: problem ----------
s2 = S[1]
set_box(find(s2, 'Slide guidance (replace)'), [
    ('India\'s DPDP Act 2023 gives every person the right to have their data erased. A company has 30 days to comply.', True, 0, 0),
    ('The data is never in one place. One person\'s records sit in a CRM, an analytics warehouse, a log store and a sealed backup tape. Four schemas, four retention rulebooks, one requester.', False, 0, 14),
    ('Today this is done by hand: an engineer searches for an email address, deletes what turns up, and closes the ticket. Nobody can show afterwards what was destroyed, what was kept, or which rule allowed it.', False, 0, 12),
    ('In the seeded company we built, one ordinary person has 675 records across those four systems, out of 39,032 rows examined. Six more people share her name and none of them are her.', False, 0, 12),
    ('The hard part is not deleting rows. It is proving what you did, and putting a name against the decision.', True, 0, 14),
], size=16)

# ---------- slide 3: product idea ----------
s3 = S[2]
box = find(s3, 'Slide guidance (replace)')
box.width = Inches(5.9)
set_box(box, [
    ('Erasure is an agent that finds every copy of one person across four systems, decides each record against the retention rules, and cannot destroy anything until a named employee signs.', True, 0, 0),
    ('1. Hunt. Name, emails and phones in, records out. A name alone is a candidate, not a match.', False, 0, 11),
    ('2. Classify. Each record is weighed against 13 retention rules, each citing its statute.', False, 0, 5),
    ('3. Gate. The plan is hashed; a named operator signs, minting a single-use approval tied to that hash.', False, 0, 6),
    ('4. Execute. Refuses if the plan changed, the signature is stale, or the rows drifted.', False, 0, 6),
    ('5. Verify. It hunts again and reports what is left: 0 live copies, 17 retained, chain valid.', False, 0, 6),
], size=11.5)
prs.slides[2].shapes.add_picture('/downloads/shots/site/hero-final-1440.png', Inches(6.75), Inches(2.45), width=Inches(6.0))
cap = s3.shapes.add_textbox(Inches(6.75), Inches(6.35), Inches(6.0), Inches(0.5))
cap.text_frame.word_wrap = True
r = cap.text_frame.paragraphs[0].add_run()
r.text = 'The live page, as it ships.'
r.font.size = Pt(11)
r.font.italic = True

# ---------- slide 4: unique ----------
s4 = S[3]
box = find(s4, 'Slide guidance (replace)')
box.width = Inches(5.9)
set_box(box, [
    ('Deletion tools delete and keep no defensible record. GRC platforms record decisions and never touch the data. Erasure does both in one chain, and the chain can be checked afterwards.', True, 0, 0),
    ('Every decision cites the rule that forced it: DPDP 2023 s.12, s.8(7), s.17(1)(e); CGST 2017 s.36; Companies Act 2013 s.128. "We kept it" carries a statute, not a policy. The receipt carries the 30-day deadline s.12 sets.', False, 0, 8),
    ('Destruction needs a single-use HMAC approval bound to the plan hash, signed by a named operator, valid 10 minutes. Alter one row after signing and execution refuses; seven such refusals are recorded and listed on the page, from no approval to a replayed one.', False, 0, 8),
    ('The ledger is append-only and hash-chained; triggers block UPDATE and DELETE.', False, 0, 8),
    ('After the run: 276 destroyed, 380 identifiers replaced, 16 retained, 3 suppressed in backups, 0 live copies left, chain valid.', False, 0, 8),
], size=11)
prs.slides[3].shapes.add_picture('/downloads/shots/site/gate-clip-still.png', Inches(6.75), Inches(2.45), width=Inches(6.0))
cap = s4.shapes.add_textbox(Inches(6.75), Inches(6.35), Inches(6.0), Inches(0.5))
cap.text_frame.word_wrap = True
r = cap.text_frame.paragraphs[0].add_run()
r.text = 'The gate holding in the live console: plan hashed, operator named, approval single use.'
r.font.size = Pt(11)
r.font.italic = True

# ---------- slide 5: tech stack ----------
s5 = S[4]
set_box(find(s5, 'Slide guidance (replace)'), [
    ('Node 22, zero runtime dependencies. node:sqlite holds all four systems: a CRM, an analytics warehouse, a log store, and a backup catalogue whose object bodies are real files on disk and are really scanned.', True, 0, 0),
    ('The gate is HMAC-SHA256 over a canonical plan hash, with a hash-chained ledger and triggers that block UPDATE and DELETE on it.', False, 0, 11),
    ('The interface is one page of plain HTML, CSS and JavaScript. No framework, no build step.', False, 0, 10),
    ('Deployment: the interface ships as a static export with one recorded run, on GitHub Pages. The full agent runs locally with npm start.', False, 0, 10),
    ('Prototype: https://swayamsgit.github.io/erasure/   ·   Source: https://github.com/swayamsgit/erasure', True, 0, 12),
    ('50 tests, all passing, including every refusal above and a tool dying mid-run. The engine, the gate and the ledger are the code this deck came from.', False, 0, 10),
    ('TrueForge harness runs locally with five tools behind MCP. Wired and demonstrated: Tool Approval, Sub-Agents, Memory, MCP Tools and Skills. Sandboxed code execution is pending: the provider rejected our key, so we declare it rather than claim it.', False, 0, 10),
], size=12.5)

# ---------- slide 6: team ----------
s6 = S[5]
def team(box_name, role, name, email, phone, year):
    box = find(s6, box_name)
    tf = box.text_frame
    for para in list(tf.paragraphs)[1:]:
        para._p.getparent().remove(para._p)
    for r_ in list(tf.paragraphs[0].runs):
        r_._r.getparent().remove(r_._r)
    lines = [role, f'Name: {name}']
    if email: lines.append(f'Email: {email}')
    if phone: lines.append(f'Phone: {phone}     Year: {year}')
    for i, line in enumerate(lines):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        if p.runs:
            p.runs[0].text = line
        else:
            r = p.add_run(); r.text = line

team('TEAM LEAD details', 'TEAM LEAD', 'Swayams Mohanty', 'swayamsdeep444@gmail.com', '+91 76810 01527', '4th year, 2027 batch, B.Tech Mechanical (Robotics & AI), OUTR')
team('MEMBER 1 details', 'MEMBER 1', 'Anwesha Rath', '', '', '')
# the template carries three member slots; this team has two, so the spare ones go
for spare in ('MEMBER 2 (OPTIONAL) details', 'MEMBER 3 (OPTIONAL) details', 'MEMBER 2 (OPTIONAL) card', 'MEMBER 3 (OPTIONAL) card'):
    box = find(s6, spare)
    box._element.getparent().remove(box._element)

# ---------- slide 7: contact, template says remove ----------
xml_slides = prs.slides._sldIdLst
slides = list(xml_slides)
xml_slides.remove(slides[6])

def rebrand(shapes):
    for sh in shapes:
        if not getattr(sh, 'has_text_frame', False):
            continue
        for para in sh.text_frame.paragraphs:
            for run in para.runs:
                if 'IIT BHUBANESWAR' in run.text.upper():
                    run.text = run.text.replace('IIT Bhubaneswar', 'OUTR, Bhubaneswar').replace('IIT BHUBANESWAR', 'OUTR, BHUBANESWAR')

for master in prs.slide_masters:
    rebrand(master.shapes)
    for layout in master.slide_layouts:
        rebrand(layout.shapes)
for slide in prs.slides:
    rebrand(slide.shapes)

prs.save(OUT)
print('saved', OUT, 'slides', len(prs.slides._sldIdLst))
