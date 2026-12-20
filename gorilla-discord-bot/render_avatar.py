import bpy, bmesh, math, sys
from mathutils import Vector, geometry
OUT = sys.argv[-1]
bpy.ops.wm.open_mainfile(filepath='/mnt/project-files/n64-ape/N64Ape.blend')
sc = bpy.context.scene
ape = bpy.data.objects['N64Ape']
T = '/tmp/av/tex/'
imgs = {'Fur':'fur.png','FurLight':'furlight.png','Face':'face.png','Hands':'hand.png','HeadFur':'headfur.png'}
for m in ape.data.materials:
    for n in m.node_tree.nodes:
        if n.type == 'TEX_IMAGE':
            n.image = bpy.data.images.load(T + imgs[m.name]); n.interpolation = 'Closest'
        if n.type == 'BSDF_PRINCIPLED':
            n.inputs['Roughness'].default_value = 0.75
            if 'Specular IOR Level' in n.inputs: n.inputs['Specular IOR Level'].default_value = 0.25

# --- find eye centres on the mesh from the face UVs
dg = bpy.context.evaluated_depsgraph_get()
eo = ape.evaluated_get(dg); me = eo.to_mesh()
uvl = me.uv_layers.active.data
face_idx = [i for i, m in enumerate(me.materials) if m.name == 'Face'][0]
me.calc_loop_triangles()
def uv_to_world(u, v):
    p = Vector((u, v, 0))
    for tri in me.loop_triangles:
        if tri.material_index != face_idx: continue
        uvs = [Vector((*uvl[l].uv, 0)) for l in tri.loops]
        if geometry.intersect_point_tri_2d(p.to_2d(), *[x.to_2d() for x in uvs]):
            co = [eo.matrix_world @ me.vertices[vi].co for vi in tri.vertices]
            return geometry.barycentric_transform(p, *uvs, *co), tri.normal.copy()
    return None, None
EYES = [(0.40, 0.47), (0.60, 0.47)]   # eye centres in the face texture (u, v)
eyes = []
for u, v in EYES:
    c, nrm = uv_to_world(u, v)
    e1, _ = uv_to_world(u + 0.11, v)
    print('eye', c, nrm, (e1 - c).length if e1 else None)
    eyes.append((c, nrm, (e1 - c).length if e1 else 0.03))

# --- glasses
black = bpy.data.materials.new('Frame'); black.use_nodes = True
b = black.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value = (0.025, 0.022, 0.022, 1)
b.inputs['Roughness'].default_value = 0.8
glass = bpy.data.materials.new('Lens'); glass.use_nodes = True
g = glass.node_tree.nodes['Principled BSDF']; g.inputs['Base Color'].default_value = (0.8, 0.9, 1, 1)
g.inputs['Roughness'].default_value = 0.02; g.inputs['Transmission Weight'].default_value = 1.0; g.inputs['IOR'].default_value = 1.05
fwd = Vector((0, -1, 0))
r = 0.0315
centers = [e[0] + fwd * 0.024 for e in eyes]
zc = sum(c.z for c in centers) / 2
centers = [Vector((c.x, min(cc.y for cc in centers), zc)) for c in centers]
parts = []
for c in centers:
    bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=r * 0.2, major_segments=8, minor_segments=4,
                                     location=c, rotation=(math.radians(90), math.radians(22.5), 0))
    o = bpy.context.object; o.data.materials.append(black); parts.append(o)
    bpy.ops.mesh.primitive_cylinder_add(radius=r * 0.97, depth=r * 0.06, vertices=8, location=c, rotation=(math.radians(90), math.radians(22.5), 0))
    o = bpy.context.object; o.data.materials.append(glass); parts.append(o)
def bar(p0, p1, rad):
    d = p1 - p0
    bpy.ops.mesh.primitive_cylinder_add(radius=rad, depth=d.length, vertices=4, location=(p0 + p1) / 2)
    o = bpy.context.object; o.rotation_euler = d.to_track_quat('Z', 'Y').to_euler(); o.data.materials.append(black)
    parts.append(o)
L, R = sorted(centers, key=lambda c: c.x)
bar(L + Vector((r * 0.9, 0, r * 0.3)), R + Vector((-r * 0.9, 0, r * 0.3)), r * 0.16)
# temple arms run back over the sides of the head
headw = ape.dimensions.x
for c, s in ((L, -1), (R, 1)):
    p0 = c + Vector((s * r * 1.05, 0, r * 0.2))
    p1 = Vector((s * 0.115, c.y + 0.16, c.z + r * 0.25))
    bar(p0, p1, r * 0.14)
for o in parts: o.data.polygons.foreach_set('use_smooth', [False] * len(o.data.polygons))

# --- scene
sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = 48; sc.cycles.use_denoising = True
import os
BANNER = os.environ.get('BANNER')
sc.render.resolution_x, sc.render.resolution_y = (1360, 480) if BANNER else (1024, 1024)
sc.view_settings.view_transform = 'Standard'
sc.world = bpy.data.worlds.new('w'); sc.world.use_nodes = True
bg = sc.world.node_tree.nodes['Background']; bg.inputs['Color'].default_value = (0.55, 0.62, 0.75, 1); bg.inputs['Strength'].default_value = 0.35
# backdrop: plain card behind, coloured
bpy.ops.mesh.primitive_plane_add(size=8, location=(0, 1.5, 0.5), rotation=(math.radians(90), 0, 0))
bd = bpy.context.object; bm = bpy.data.materials.new('bd'); bm.use_nodes = True
bn = bm.node_tree.nodes; bn.remove(bn['Principled BSDF']); em = bn.new('ShaderNodeEmission')
em.inputs['Color'].default_value = (0.75, 0.03, 0.03, 1); em.inputs['Strength'].default_value = 1.0
bm.node_tree.links.new(em.outputs[0], bn['Material Output'].inputs['Surface']); bd.data.materials.append(bm)
def light(name, loc, energy, size=1.0):
    l = bpy.data.lights.new(name, 'AREA'); l.energy = energy; l.size = size
    o = bpy.data.objects.new(name, l); sc.collection.objects.link(o); o.location = loc
    o.rotation_euler = (Vector((0, 0, 0.4)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
light('key', (-1.2, -1.6, 1.5), 110, 1.2)
light('fill', (1.4, -1.2, 0.8), 35, 1.5)
light('rim', (0.8, 1.0, 1.4), 90, 0.8)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
tgt = Vector((0.02, -0.05, zc - 0.12))
ang = math.radians(float(sys.argv[-2])) if len(sys.argv) > 2 and sys.argv[-2].lstrip('-').isdigit() else math.radians(20)
dist = 2.0 if os.environ.get('BANNER') else 0.95
cam.location = tgt + Vector((dist * math.sin(ang), -dist * math.cos(ang), 0.12))
cam.data.lens = 50
if BANNER:
    cam.data.lens = 50; cam.data.shift_x = -0.2; cam.data.shift_y = 0.06
cam.rotation_euler = (tgt - cam.location).to_track_quat('-Z', 'Y').to_euler()
sc.render.filepath = OUT
bpy.ops.render.render(write_still=True)
