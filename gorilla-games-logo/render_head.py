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

# --- keep only the head
import bmesh
hg = ape.vertex_groups.get('Head')
print('groups', [g.name for g in ape.vertex_groups])
bm = bmesh.new(); bm.from_mesh(ape.data)
dl = bm.verts.layers.deform.active
kill = [v for v in bm.verts if v[dl].get(hg.index, 0.0) < 0.5]
bmesh.ops.delete(bm, geom=kill, context='VERTS'); bm.to_mesh(ape.data); bm.free()
for m in list(ape.modifiers):
    if m.type == 'ARMATURE': ape.modifiers.remove(m)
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

# --- scene
sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = 48; sc.cycles.use_denoising = True
sc.render.resolution_x = sc.render.resolution_y = 1024
sc.render.film_transparent = True
sc.view_settings.view_transform = 'Standard'
sc.world = bpy.data.worlds.new('w'); sc.world.use_nodes = True
bg = sc.world.node_tree.nodes['Background']; bg.inputs['Color'].default_value = (0.55, 0.62, 0.75, 1); bg.inputs['Strength'].default_value = 0.35
def light(name, loc, energy, size=1.0):
    l = bpy.data.lights.new(name, 'AREA'); l.energy = energy; l.size = size
    o = bpy.data.objects.new(name, l); sc.collection.objects.link(o); o.location = loc
    o.rotation_euler = (Vector((0, 0, 0.4)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
light('key', (-1.2, -1.6, 1.5), 110, 1.2)
light('fill', (1.4, -1.2, 0.8), 35, 1.5)
light('rim', (0.8, 1.0, 1.4), 90, 0.8)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
zc = eyes[0][0].z
tgt = Vector((0, -0.05, zc + 0.0))
ang = math.radians(float(sys.argv[-2])) if len(sys.argv) > 2 and sys.argv[-2].lstrip('-').isdigit() else math.radians(20)
dist = 1.6
cam.location = tgt + Vector((dist * math.sin(ang), -dist * math.cos(ang), 0.12))
cam.data.lens = 50
cam.data.type='ORTHO'; cam.data.ortho_scale = 0.36
cam.rotation_euler = (tgt - cam.location).to_track_quat('-Z', 'Y').to_euler()
sc.render.filepath = OUT
bpy.ops.render.render(write_still=True)
