# Executed inside pose_render.py (ANIM_IMAGE set): project the repaint onto the body and move the rig.
from bpy_extras.object_utils import world_to_camera_view

shorts.hide_render = True
floor.hide_render = True
for o in meshes:
    if o is not body:
        o.hide_render = True
for m in body.modifiers:
    if m.type == 'SUBSURF':
        m.show_viewport = False
update()
dg = bpy.context.evaluated_depsgraph_get()
ev = body.evaluated_get(dg)
me = ev.to_mesh()
co = [ev.matrix_world @ v.co for v in me.vertices]
assert len(co) >= len(body.data.vertices) or len(me.loops) > 0
uvs = []
for lp in me.loops:
    c = world_to_camera_view(scene, cam, co[lp.vertex_index])
    uvs.append((c.x, c.y))
ev.to_mesh_clear()
# the evaluated mesh may have helper geometry masked away, so build a static copy topology map
mask_mods = [m for m in body.modifiers if m.type == 'MASK']
if mask_mods:
    for m in mask_mods:
        m.show_viewport = False
    update()
    dg = bpy.context.evaluated_depsgraph_get()
    ev = body.evaluated_get(dg)
    me = ev.to_mesh()
    co = [ev.matrix_world @ v.co for v in me.vertices]
    uvs = []
    for lp in me.loops:
        c = world_to_camera_view(scene, cam, co[lp.vertex_index])
        uvs.append((c.x, c.y))
    ev.to_mesh_clear()
    for m in mask_mods:
        m.show_viewport = True
assert len(uvs) == len(body.data.loops), (len(uvs), len(body.data.loops))
layer = body.data.uv_layers.new(name='proj')
layer.data.foreach_set('uv', [x for uv in uvs for x in uv])
body.data.uv_layers.active = layer
layer.active_render = True
for m in body.modifiers:
    if m.type == 'SUBSURF':
        m.show_viewport = True

mat = bpy.data.materials.new('proj')
mat.use_nodes = True
nt = mat.node_tree
nt.nodes.clear()
uvn = nt.nodes.new('ShaderNodeUVMap')
uvn.uv_map = 'proj'
tex = nt.nodes.new('ShaderNodeTexImage')
tex.image = bpy.data.images.load(os.environ['ANIM_IMAGE'])
tex.extension = 'EXTEND'
emit = nt.nodes.new('ShaderNodeEmission')
out = nt.nodes.new('ShaderNodeOutputMaterial')
nt.links.new(uvn.outputs['UV'], tex.inputs['Vector'])
nt.links.new(tex.outputs['Color'], emit.inputs['Color'])
nt.links.new(emit.outputs['Emission'], out.inputs['Surface'])
replace_materials(body, mat)

scene.view_settings.view_transform = 'Standard'   # show the painted colours unchanged
scene.view_settings.look = 'None'
scene.cycles.samples = 6
scene.render.resolution_x, scene.render.resolution_y = 600, 400
base = dict(PLANCHE)
frames = os.path.join(ROOT, 'renders', 'anim')
os.makedirs(frames, exist_ok=True)
N = 16
for i in range(N):
    k = (1 - math.cos(2 * math.pi * i / N)) / 2          # 0 -> 1 -> 0, loops cleanly
    delta = 16.0 * k                                    # degrees less lean
    pose_planche(dict(base, upperarm=base['upperarm'] - delta, forearm=base['forearm'] - delta, tilt=base['tilt'] - 5.0 * k))
    scene.render.filepath = os.path.join(frames, f'f{i:02d}.png')
    bpy.ops.render.render(write_still=True)
print('anim done', N)
