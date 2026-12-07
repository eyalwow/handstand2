"""Pose the MakeHuman athlete into a full planche and render it with Cycles.

World axes after build: Z up, the character faces -Y, its left side is +X.
Planche layout used here: head toward -Y, feet toward +Y, chest facing the floor, camera on +X.
usage: python pose_render.py [look ...] [--samples N] [--width W] [--tag T]
"""
import os, sys, math

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['BLENDER_USER_RESOURCES'] = os.path.join(ROOT, 'bl-user')

import bpy, addon_utils
from mathutils import Vector, Matrix, Quaternion

args = sys.argv[1:]
def opt(name, default):
    if name in args:
        i = args.index(name)
        v = args[i + 1]
        del args[i:i + 2]
        return type(default)(v)
    return default
SAMPLES = opt('--samples', 48)
WIDTH = opt('--width', 1200)
TAG = opt('--tag', '')
POSE = opt('--pose', 'planche')
LOOKS = args or ['skin']

bpy.ops.wm.open_mainfile(filepath=os.path.join(ROOT, 'athlete_base.blend'))
addon_utils.enable('bl_ext.user_default.mpfb', default_set=True, handle_error=None)
scene = bpy.context.scene
rig = next(o for o in scene.objects if o.type == 'ARMATURE')
body = next(o for o in scene.objects if o.type == 'MESH' and o.name == 'Human')
meshes = [o for o in scene.objects if o.type == 'MESH']

def V(*a):
    return Vector(a).normalized()

def update():
    bpy.context.view_layer.update()

def head(n):
    return rig.matrix_world @ rig.pose.bones[n].head

def tail(n):
    return rig.matrix_world @ rig.pose.bones[n].tail

def rotate_world(name, q):
    """Rotate a pose bone by world quaternion q about its own head."""
    pb = rig.pose.bones[name]
    mw = rig.matrix_world @ pb.matrix
    h = mw.translation.copy()
    m = Matrix.Translation(h) @ q.to_matrix().to_4x4() @ Matrix.Translation(-h) @ mw
    pb.matrix = rig.matrix_world.inverted() @ m
    update()

def aim(name, direction, end=None):
    """Point the segment from bone `name` head to `end` bone head (or own tail) along direction."""
    start = head(name)
    stop = head(end) if end else tail(name)
    rotate_world(name, (stop - start).normalized().rotation_difference(direction.normalized()))

def ang(deg, lateral=0.0):
    """Direction in the side plane: 0 deg = toward feet (+Y), 90 = up, -90 = down. lateral = +X share."""
    r = math.radians(deg)
    return V(lateral, math.cos(r), math.sin(r))

def pose_planche(p):
    for pb in rig.pose.bones:
        pb.matrix_basis.identity()
    update()
    # whole body: face down, head toward -Y
    rotate_world('root', Matrix.Rotation(math.radians(p.get('root', 90) + p['tilt']), 3, 'X').to_quaternion())
    # trunk: slight rounding of upper back (protraction) and posterior pelvic tilt
    for n, d in p['spine'].items():
        rotate_world(n, Matrix.Rotation(math.radians(d), 3, 'X').to_quaternion())
    for side, s in (('L', 1), ('R', -1)):
        rotate_world('clavicle.' + side, Matrix.Rotation(math.radians(p['shrug']), 3, 'X').to_quaternion())
        rotate_world('shoulder01.' + side, Matrix.Rotation(math.radians(p['protract']) * -s, 3, 'Y').to_quaternion())
        aim('upperarm01.' + side, ang(p['upperarm'], s * p['arm_out']), 'lowerarm01.' + side)
        aim('lowerarm01.' + side, ang(p['forearm'], s * p['fore_out']), 'wrist.' + side)
        aim('upperleg01.' + side, ang(p['thigh'], s * p['leg_in']), 'lowerleg01.' + side)
        aim('lowerleg01.' + side, ang(p['shin'], s * p['leg_in']), 'foot.' + side)
        aim('foot.' + side, ang(p['foot'], 0), 'toe3-1.' + side)
        for t in range(1, 6):
            for j in (1, 2, 3):
                n = f'toe{t}-{j}.{side}'
                if n in rig.pose.bones:
                    aim(n, ang(p['foot'] + 4))
        hand(side, s, p)
    rotate_world('neck01', Matrix.Rotation(math.radians(p['neck']), 3, 'X').to_quaternion())
    rotate_world('head', Matrix.Rotation(math.radians(p['head']), 3, 'X').to_quaternion())

def hand(side, s, p):
    """Flat palm on the floor: fingers forward and turned out, spread, nothing curled."""
    fingers = V(s * p['hand_out'], p['hand_dir'], 0.0)
    wrist, mid = 'wrist.' + side, f'finger3-1.{side}'
    aim(wrist, fingers, mid)
    # roll about the finger axis until the knuckle line is level with the palm facing down
    across = (head(f'finger5-1.{side}') - head(f'finger2-1.{side}'))
    across -= fingers * across.dot(fingers)
    want = Vector((0, 0, 1)).cross(fingers) * s   # pinky side when the palm faces the floor
    angle = across.normalized().angle(want.normalized())
    if across.cross(want).dot(fingers) < 0:
        angle = -angle
    rotate_world(wrist, Quaternion(fingers, angle))
    spread = {2: -11, 3: -2, 4: 7, 5: 17}
    for f, deg in spread.items():
        d = Matrix.Rotation(math.radians(deg * s), 3, 'Z') @ fingers
        for j in (1, 2, 3):
            n = f'finger{f}-{j}.{side}'
            aim(n, V(d.x, d.y, -0.04 if j == 1 else -0.01))
    thumb = (-want * 0.75 + fingers * 0.66 + Vector((0, 0, -0.06))).normalized()
    for j in (1, 2, 3):
        aim(f'finger1-{j}.{side}', thumb if j == 1 else (-want * 0.55 + fingers * 0.83).normalized())

PLANCHE = {
    'tilt': 1.0,
    'spine': {'spine05': 2.0, 'spine04': 2.0, 'spine02': 4.0, 'spine01': 3.0},
    'shrug': -4.0, 'protract': 9.0,
    'upperarm': -66.0, 'arm_out': 0.06, 'forearm': -70.0, 'fore_out': 0.02,
    'thigh': 1.0, 'shin': 2.0, 'leg_in': -0.055, 'foot': -4.0,
    'neck': -14.0, 'head': -12.0, 'hand_out': 1.0, 'hand_dir': 0.35,
}

# ---------- balance: whole-body centre of mass from de Leva (1996) male segment masses ----------
def mid(a, b, f):
    return a + (b - a) * f

def centre_of_mass():
    parts = []
    parts.append((6.94, mid(head('neck01'), tail('head'), 0.6)))
    sh_c = (head('upperarm01.L') + head('upperarm01.R')) / 2
    hip_c = (head('upperleg01.L') + head('upperleg01.R')) / 2
    parts.append((43.46, mid(sh_c, hip_c, 0.45)))
    for s in 'LR':
        sh, el, wr = head('upperarm01.' + s), head('lowerarm01.' + s), head('wrist.' + s)
        hp, kn, an = head('upperleg01.' + s), head('lowerleg01.' + s), head('foot.' + s)
        toe = head('toe3-1.' + s)
        parts += [(2.71, mid(sh, el, 0.58)), (1.62, mid(el, wr, 0.46)), (0.61, mid(wr, head('finger3-1.' + s), 0.8)),
                  (14.16, mid(hp, kn, 0.41)), (4.33, mid(kn, an, 0.45)), (1.37, mid(an, toe, 0.44))]
    total = sum(m for m, _ in parts)
    com = Vector((0, 0, 0))
    for m, p in parts:
        com += p * (m / total)
    return com

def palm_point():
    """Centre of the support surface: between wrists and knuckles."""
    pts = [mid(head('wrist.' + s), head('finger3-1.' + s), 0.55) for s in 'LR']
    return (pts[0] + pts[1]) / 2

def solve_arm_angle(p, lo=None, hi=None):
    lo, hi = p.get('range', (-85.0, -30.0)) if lo is None else (lo, hi)
    """Choose the arm lean that puts the centre of mass over the hands."""
    for _ in range(18):
        a = (lo + hi) / 2
        q = dict(p, upperarm=a, forearm=a - 3.0)
        pose_planche(q)
        err = centre_of_mass().y - palm_point().y   # + means mass is behind (toward feet) the hands
        if err > 0:
            lo = a      # lean more: arm closer to horizontal
        else:
            hi = a
    return q

POSES = {
    'planche': dict(PLANCHE),
    'straddle': dict(PLANCHE, leg_in=0.85, thigh=3.0, shin=3.0),
    'tuck': dict(PLANCHE, spine={'spine05': 3.0, 'spine04': 3.0, 'spine02': 5.0, 'spine01': 4.0},
                 tilt=-17.0, thigh=-152.0, shin=-14.0, foot=-28.0, leg_in=-0.02, neck=-6.0),
    'handstand': dict(PLANCHE, root=180, tilt=0.0, spine={}, shrug=14.0, protract=0.0, thigh=90.0, shin=90.0, foot=88.0,
                      leg_in=-0.05, neck=0.0, head=0.0, arm_out=0.03, fore_out=0.0, hand_out=0.12, hand_dir=-1.0,
                      range=(-105.0, -75.0)),
}
# ---------- front lever: face up under a bar, mass directly below the grip ----------
# After the roll about the long axis the .L bones sit on -X, so lateral signs are mirrored.
LEVER = {'arm_out': 0.03, 'leg_in': 0.035, 'thigh': 0.0, 'shin': 0.0, 'foot': -6.0, 'neck': -12.0, 'head': -8.0}

def grip_point():
    pts = [mid(head('wrist.' + s), head(f'finger3-1.{s}'), 0.8) for s in 'LR']
    return (pts[0] + pts[1]) / 2

def grip_hand(side, s, direction):
    """Overhand grip: palm toward the feet, fingers wrapping over a bar that runs along X."""
    wrist, knuckle = 'wrist.' + side, f'finger3-1.{side}'
    aim(wrist, direction, knuckle)
    across = head(f'finger5-1.{side}') - head(f'finger2-1.{side}')
    across -= direction * across.dot(direction)
    want = Vector((-s, 0, 0))                      # pinky side is lateral
    angle = across.normalized().angle(want)
    if across.cross(want).dot(direction) < 0:
        angle = -angle
    rotate_world(wrist, Quaternion(direction, angle))
    base = math.degrees(math.atan2(direction.z, direction.y))
    for f in (2, 3, 4, 5):
        for j, curl in ((1, 40), (2, 125), (3, 195)):
            aim(f'finger{f}-{j}.{side}', ang(base - curl))
    for j, a in ((1, 5.0), (2, -5.0), (3, 25.0)):
        d = ang(a)
        aim(f'finger1-{j}.{side}', V(s * 0.45, d.y, d.z))

def pose_lever(a):
    p = LEVER
    for pb in rig.pose.bones:
        pb.matrix_basis.identity()
    update()
    face_down = Matrix.Rotation(math.radians(90), 3, 'X')
    rotate_world('root', (Matrix.Rotation(math.radians(180), 3, 'Y') @ face_down).to_quaternion())
    for side, s in (('L', 1), ('R', -1)):
        aim('upperarm01.' + side, ang(a, -s * p['arm_out']), 'lowerarm01.' + side)
        aim('lowerarm01.' + side, ang(a, -s * p['arm_out'] * 0.3), 'wrist.' + side)
        aim('upperleg01.' + side, ang(p['thigh'], s * p['leg_in']), 'lowerleg01.' + side)
        aim('lowerleg01.' + side, ang(p['shin'], s * p['leg_in']), 'foot.' + side)
        aim('foot.' + side, ang(p['foot']), 'toe3-1.' + side)
        for t in range(1, 6):
            for j in (1, 2, 3):
                n = f'toe{t}-{j}.{side}'
                if n in rig.pose.bones:
                    aim(n, ang(p['foot'] - 4))
        grip_hand(side, s, ang(a))
    rotate_world('neck01', Matrix.Rotation(math.radians(p['neck']), 3, 'X').to_quaternion())
    rotate_world('head', Matrix.Rotation(math.radians(p['head']), 3, 'X').to_quaternion())

def solve_lever(lo=15.0, hi=89.0):
    for _ in range(18):
        a = (lo + hi) / 2
        pose_lever(a)
        if centre_of_mass().y - grip_point().y > 0:   # mass is toward the feet: reach the grip that way
            hi = a
        else:
            lo = a
    return a

if POSE == 'frontlever':
    _a = solve_lever()
    print('balance: com-grip offset (m)', round(centre_of_mass().y - grip_point().y, 3), 'arm angle from vertical (deg)', round(90 - _a, 1))
else:
    PLANCHE = solve_arm_angle(POSES[POSE])
    pose_planche(PLANCHE)
    _com, _palm = centre_of_mass(), palm_point()
    _sh = (head('upperarm01.L') + head('upperarm01.R')) / 2
    _wr = (head('wrist.L') + head('wrist.R')) / 2
    _lean = math.degrees(math.atan2(_wr.y - _sh.y, _sh.z - _wr.z))
    print('balance: com-palm offset (m)', round(_com.y - _palm.y, 3), 'arm lean from vertical (deg)', round(_lean, 1))

def evaluated_points():
    dg = bpy.context.evaluated_depsgraph_get()
    pts = {}
    for o in meshes:
        e = o.evaluated_get(dg)
        me = e.to_mesh()
        pts[o.name] = [e.matrix_world @ v.co for v in me.vertices]
        e.to_mesh_clear()
    return pts

pts = evaluated_points()
allp = [v for vs in pts.values() for v in vs]
floor_z = min(v.z for v in pts['Human'])
rig.location.z -= floor_z - (0.7 if POSE == 'frontlever' else 0.0)   # the lever hangs clear of the floor
update()
pts = evaluated_points()
allp = [v for vs in pts.values() for v in vs]
lo = Vector((min(v.x for v in allp), min(v.y for v in allp), min(v.z for v in allp)))
hi = Vector((max(v.x for v in allp), max(v.y for v in allp), max(v.z for v in allp)))
sh = (head('upperarm01.L') + head('upperarm01.R')) / 2
wr = (head('wrist.L') + head('wrist.R')) / 2
foot_low = min(v.z for v in pts['Human'] if v.y > hi.y - 0.35)
print('bounds', [round(x, 2) for x in lo], [round(x, 2) for x in hi])
print('shoulder ahead of wrist (m)', round(wr.y - sh.y, 3), 'feet clearance (m)', round(foot_low, 3))

# ---------- shorts: marked in rest space, duplicated from the posed body and pushed out ----------
def rest_coords():
    if body.data.shape_keys:
        mix = body.shape_key_add(name='_mix', from_mix=True)
        co = [d.co.copy() for d in mix.data]
        body.shape_key_remove(mix)
        return co
    return [v.co.copy() for v in body.data.vertices]

def make_shorts():
    import bmesh
    arm = rig.data.bones
    waist = (arm['spine05'].head_local.z + arm['spine04'].head_local.z) / 2
    thigh = arm['upperleg02.L'].head_local.z
    knee = arm['lowerleg01.L'].head_local.z
    low = thigh + (knee - thigh) * 0.45
    attr = body.data.attributes.new('shorts', 'FLOAT', 'POINT')
    attr.data.foreach_set('value', [1.0 if low <= c.z <= waist and abs(c.x) < 0.24 else 0.0 for c in rest_coords()])
    update()
    dg = bpy.context.evaluated_depsgraph_get()
    ev = body.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=dg)
    ob = bpy.data.objects.new('Shorts', me)
    scene.collection.objects.link(ob)
    ob.matrix_world = ev.matrix_world.copy()
    keep = [d.value > 0.5 for d in me.attributes['shorts'].data]
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not keep[v.index]], context='VERTS')
    bm.normal_update()
    for v in bm.verts:
        v.co += v.normal * 0.006
    bm.to_mesh(me)
    bm.free()
    mat = bpy.data.materials.new('shorts')
    mat.use_nodes = True
    n = mat.node_tree.nodes['Principled BSDF']
    n.inputs['Base Color'].default_value = (0.012, 0.014, 0.013, 1)
    n.inputs['Roughness'].default_value = 0.62
    me.materials.clear()
    me.materials.append(mat)
    for poly in me.polygons:
        poly.material_index = 0
        poly.use_smooth = True
    ob.modifiers.new('solid', 'SOLIDIFY').thickness = 0.004
    ob.modifiers.new('sub', 'SUBSURF').render_levels = 2
    return ob

shorts = make_shorts()

for o in meshes:
    for poly in o.data.polygons:
        poly.use_smooth = True
sub = body.modifiers.new('sub', 'SUBSURF')
sub.levels = 1
sub.render_levels = 2

def srgb(h):
    def f(c):
        c = int(c, 16) / 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (f(h[0:2]), f(h[2:4]), f(h[4:6]), 1.0)

def principled(name, color, rough=0.5, spec=0.5):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    b = mat.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = srgb(color)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Specular IOR Level'].default_value = spec
    return mat

def tune_skin():
    for mat in body.data.materials:
        if not mat or not mat.use_nodes:
            continue
        for n in mat.node_tree.nodes:
            if n.type == 'BSDF_PRINCIPLED':
                n.inputs['Roughness'].default_value = 0.46
                n.inputs['Subsurface Weight'].default_value = 0.12
                n.inputs['Subsurface Scale'].default_value = 0.012

def muscle_weights():
    """Vertex attribute marking the main planche muscles from bone-relative position."""
    me = body.data
    attr = me.attributes.get('work') or me.attributes.new('work', 'FLOAT', 'POINT')
    rest = [b.co.copy() for b in me.vertices]
    if me.shape_keys:
        mix = body.shape_key_add(name='_mix', from_mix=True)
        rest = [d.co.copy() for d in mix.data]
        body.shape_key_remove(mix)
    arm = rig.data.bones
    S = {s: arm['upperarm01.' + s].head_local for s in 'LR'}
    E = {s: arm['lowerarm01.' + s].head_local for s in 'LR'}
    chest_z = arm['spine01'].head_local.z
    waist_z = arm['spine04'].head_local.z
    hip_z = arm['upperleg01.L'].head_local.z
    def smooth(x):
        x = max(0.0, min(1.0, x))
        return x * x * (3 - 2 * x)
    vals = []
    for i, p in enumerate(rest):
        w = 0.0
        front = smooth((-p.y + 0.01) / 0.05)  # character faces -Y in rest space
        for s in 'LR':
            d = (p - S[s]).length
            w = max(w, smooth((0.12 - d) / 0.05) * max(front, 0.35))  # anterior deltoid
        ax = abs(p.x)
        if chest_z - 0.07 < p.z < chest_z + 0.11 and ax < 0.17:
            w = max(w, front * smooth((0.17 - ax) / 0.05) * smooth((p.z - (chest_z - 0.07)) / 0.04))  # pectorals
        if hip_z + 0.02 < p.z < chest_z - 0.08 and ax < 0.11:
            w = max(w, front * smooth((0.11 - ax) / 0.04) * 0.9)  # abdominals
        vals.append(w)
    attr.data.foreach_set('value', vals)

def sculpt_material(base_hex, accent_hex, rough, accent=True):
    mat = principled('sculpt', base_hex, rough, 0.35)
    if accent:
        nt = mat.node_tree
        b = nt.nodes['Principled BSDF']
        a = nt.nodes.new('ShaderNodeAttribute')
        a.attribute_name = 'work'
        mix = nt.nodes.new('ShaderNodeMix')
        mix.data_type = 'RGBA'
        mix.inputs['A'].default_value = srgb(base_hex)
        mix.inputs['B'].default_value = srgb(accent_hex)
        nt.links.new(a.outputs['Fac'], mix.inputs['Factor'])
        nt.links.new(mix.outputs['Result'], b.inputs['Base Color'])
    return mat

def replace_materials(ob, mat):
    ob.data.materials.clear()
    ob.data.materials.append(mat)
    for poly in ob.data.polygons:
        poly.material_index = 0

# ---------- stage ----------
cx, cy = 0.0, (lo.y + hi.y) / 2
length = hi.y - lo.y
cam_data = bpy.data.cameras.new('cam')
cam_data.lens = 135
cam = bpy.data.objects.new('cam', cam_data)
scene.collection.objects.link(cam)
dist = max(length * {'straddle': 1.46, 'tuck': 1.7}.get(POSE, 1.16), hi.z * 1.72) * cam_data.lens / cam_data.sensor_width
target = Vector((0, cy, hi.z * 0.50))
elev = math.radians({'straddle': 24, 'frontlever': 4}.get(POSE, 5))
az = math.radians({'straddle': 42, 'handstand': 5, 'frontlever': 18}.get(POSE, 7))  # toward the head so both hands read
if POSE == 'frontlever':
    g = grip_point()
    bpy.ops.mesh.primitive_cylinder_add(radius=0.016, depth=1.15, location=(0, g.y + 0.016, g.z), rotation=(0, math.pi / 2, 0))
    bar_ob = bpy.context.object
    steel = bpy.data.materials.new('steel')
    steel.use_nodes = True
    steel.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.05, 0.055, 0.055, 1)
    steel.node_tree.nodes['Principled BSDF'].inputs['Metallic'].default_value = 0.8
    steel.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.35
    bar_ob.data.materials.append(steel)
    low_z, high_z = lo.z, max(hi.z, g.z + 0.05)
    dist = max(length * 1.2, (high_z - low_z) * 1.75) * cam_data.lens / cam_data.sensor_width
    target = Vector((0, cy, (low_z + high_z) / 2))
cam.location = target + Vector((math.cos(elev) * math.cos(az), -math.cos(elev) * math.sin(az), math.sin(elev))) * dist
cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
scene.camera = cam

def area(name, loc, energy, size, color=(1, 1, 1)):
    l = bpy.data.lights.new(name, 'AREA')
    l.energy = energy
    l.size = size
    l.color = color
    o = bpy.data.objects.new(name, l)
    o.location = loc
    o.rotation_euler = (Vector((0, cy, 0.4)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(o)
    return o

area('key', (2.0, cy - 1.7, 2.5), 90, 1.2, (1.0, 0.95, 0.90))
area('fill', (2.6, cy + 1.6, 0.9), 22, 2.2, (0.86, 0.92, 1.0))
area('rim', (-1.6, cy + 0.9, 1.9), 120, 0.8, (0.78, 0.90, 1.0))
area('rim2', (-1.4, cy - 1.8, 1.3), 55, 0.6, (1.0, 0.92, 0.82))

bpy.ops.mesh.primitive_plane_add(size=40, location=(0, cy, -0.001))
floor = bpy.context.object
floor.is_shadow_catcher = True
floor.hide_render = POSE == 'frontlever'

world = bpy.data.worlds.new('w')
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes['Background']
bg.inputs['Color'].default_value = (0.055, 0.062, 0.058, 1)
bg.inputs['Strength'].default_value = 1.0

scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = SAMPLES
scene.cycles.use_denoising = True
scene.render.threads_mode = 'FIXED'
scene.render.threads = 4
scene.render.film_transparent = True
scene.render.resolution_x = WIDTH
scene.render.resolution_y = int(WIDTH * 2 / 3)
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'

os.makedirs(os.path.join(ROOT, 'renders'), exist_ok=True)
original_body = [m for m in body.data.materials]
muscle_weights()
others = [o for o in meshes if o is not body]

def export_joints():
    """2D pixel positions of the joints as the camera sees them: ground truth for checking repaints."""
    import json
    from bpy_extras.object_utils import world_to_camera_view
    update()
    names = {'head': 'head', 'neck': 'neck01'}
    for s in 'LR':
        names.update({f'shoulder_{s}': f'upperarm01.{s}', f'elbow_{s}': f'lowerarm01.{s}', f'wrist_{s}': f'wrist.{s}',
                      f'knuckle_{s}': f'finger3-1.{s}', f'hip_{s}': f'upperleg01.{s}', f'knee_{s}': f'lowerleg01.{s}',
                      f'ankle_{s}': f'foot.{s}', f'toe_{s}': f'toe3-1.{s}'})
    w, h = scene.render.resolution_x, scene.render.resolution_y
    out = {}
    for key, bone in names.items():
        c = world_to_camera_view(scene, cam, head(bone))
        out[key] = [round(c.x * w, 1), round((1 - c.y) * h, 1), round(c.z, 3)]
    with open(os.path.join(ROOT, 'renders', f'{POSE}_joints.json'), 'w') as fh:
        json.dump({'width': w, 'height': h, 'joints': out}, fh)

export_joints()
if os.environ.get('ANIM_IMAGE'):
    exec(open(os.path.join(ROOT, 'scripts', 'anim_block.py'), encoding='utf-8').read())
    sys.exit(0)
if os.environ.get('JOINTS_ONLY'):
    sys.exit(0)

for look in LOOKS:
    for o in others:
        o.hide_render = False
    if look == 'skin':
        tune_skin()
    elif look == 'sculpt':
        replace_materials(body, sculpt_material('cfd3cc', 'b4ec4a', 0.52))
        for o in others:
            o.hide_render = True
    elif look == 'graphite':
        replace_materials(body, sculpt_material('5b625f', 'c6f76a', 0.34))
        for o in others:
            o.hide_render = True
    elif look == 'clay':
        replace_materials(body, sculpt_material('a89d91', 'c6f76a', 0.72, accent=False))
        for o in others:
            o.hide_render = True
    scene.render.filepath = os.path.join(ROOT, 'renders', f'{POSE}_{look}{TAG}.png')
    bpy.ops.render.render(write_still=True)
    print('rendered', scene.render.filepath)
