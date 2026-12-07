"""Large-range movements with fixed contacts (2-bone IK) and automatic biomechanical checks.

Athlete frame: faces -Y when standing, left side +X, floor at z=0. Camera on +X side.
usage: python moves.py MOVE [--frames 0,1] [--anim N] [--samples S] [--width W] [--check-only]
"""
import os, sys, math, json

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['BLENDER_USER_RESOURCES'] = os.path.join(ROOT, 'bl-user')
import bpy, addon_utils
from mathutils import Vector, Matrix, Quaternion

SRC = open(os.path.join(ROOT, 'scripts', 'pose_render.py'), encoding='utf-8').read()
def section(start, end):
    return SRC[SRC.index(start):SRC.index(end)]

args = sys.argv[1:]
def opt(name, default):
    if name in args:
        i = args.index(name); v = args[i + 1]; del args[i:i + 2]
        return type(default)(v)
    return default
SAMPLES = opt('--samples', 16)
WIDTH = opt('--width', 1200)
ANIM = opt('--anim', 0)
FRAMES = opt('--frames', '0,1')
CHECK_ONLY = '--check-only' in args
if CHECK_ONLY:
    args.remove('--check-only')
MOVE = args[0]
POSE = MOVE

bpy.ops.wm.open_mainfile(filepath=os.path.join(ROOT, 'athlete_base.blend'))
addon_utils.enable('bl_ext.user_default.mpfb', default_set=True, handle_error=None)
scene = bpy.context.scene
rig = next(o for o in scene.objects if o.type == 'ARMATURE')
body = next(o for o in scene.objects if o.type == 'MESH' and o.name == 'Human')
meshes = [o for o in scene.objects if o.type == 'MESH']

# shared helpers, mannequin dressing and materials from the still renderer
exec(section('def V(*a):', 'def pose_planche(p):'))
exec(section('def hand(side, s, p):', 'PLANCHE = {'))
exec(section('def mid(a, b, f):', 'def palm_point():'))

BASE = rig.location.copy()
def centre(a):
    return (head(a + '.L') + head(a + '.R')) / 2

def reset():
    for pb in rig.pose.bones:
        pb.matrix_basis.identity()
    rig.location = BASE
    update()

reset()
UPPER = (head('lowerarm01.L') - head('upperarm01.L')).length
FORE = (head('wrist.L') - head('lowerarm01.L')).length
THIGH = (head('lowerleg01.L') - head('upperleg01.L')).length
SHIN = (head('foot.L') - head('lowerleg01.L')).length
ARM = UPPER + FORE
FOOT_REST = (head('toe3-1.L') - head('foot.L')).normalized()
BODY_LINE = (centre('upperarm01') - centre('foot')).length
SHOULDER_X = abs(head('upperarm01.L').x)
rest_pts = None

def mesh_points(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    e = ob.evaluated_get(dg)
    me = e.to_mesh()
    pts = [e.matrix_world @ v.co for v in me.vertices]
    e.to_mesh_clear()
    return pts

ANKLE_H = head('foot.L').z - min(v.z for v in mesh_points(body))
WRIST_H = 0.031

def two_bone(upper, lower, end, target, pole):
    """Point bones `upper` and `lower` so `end` reaches target, bending toward pole."""
    s = head(upper)
    a = (head(lower) - s).length
    b = (head(end) - head(lower)).length
    to = target - s
    d = min(max(to.length, abs(a - b) + 1e-4), (a + b) * 0.9995)
    u = to.normalized()
    v = pole - u * pole.dot(u)
    v.normalize()
    cos_a = max(-1.0, min(1.0, (a * a + d * d - b * b) / (2 * a * d)))
    joint = s + u * (a * cos_a) + v * (a * math.sqrt(1 - cos_a * cos_a))
    aim(upper, joint - s, lower)
    aim(lower, target - head(lower), end)

def direction(deg, lateral=0.0):
    """Side-plane direction: 0 = forward (-Y), 90 = up, -90 = down, 180 = backward."""
    r = math.radians(deg)
    return Vector((lateral, -math.cos(r), math.sin(r))).normalized()

def grip(side, along, pinky, palm, curl=(40, 125, 195)):
    """Close the hand on a bar: `along` wrist->knuckles, `pinky` knuckle line, `palm` palm normal."""
    wrist, knuckle = 'wrist.' + side, f'finger3-1.{side}'
    along, pinky, palm = along.normalized(), pinky.normalized(), palm.normalized()
    aim(wrist, along, knuckle)
    across = head(f'finger5-1.{side}') - head(f'finger2-1.{side}')
    across -= along * across.dot(along)
    angle = across.normalized().angle(pinky)
    if across.cross(pinky).dot(along) < 0:
        angle = -angle
    rotate_world(wrist, Quaternion(along, angle))
    def curled(deg):
        r = math.radians(deg)
        return along * math.cos(r) + palm * math.sin(r)
    for f in (2, 3, 4, 5):
        for j, c in enumerate(curl, 1):
            aim(f'finger{f}-{j}.{side}', curled(c))
    for j, w in ((1, (0.7, 0.55, 0.35)), (2, (0.35, 0.85, 0.35)), (3, (0.1, 0.9, 0.1))):
        aim(f'finger1-{j}.{side}', -pinky * w[0] + palm * w[1] + along * w[2])

def lerp(a, b, t):
    return a + (b - a) * t

def move_params(name, t):
    """t=0 start position, t=1 deepest/highest position of the repetition."""
    p = dict(spine={}, shrug=0.0, neck=0.0, head=0.0, lean=0.0, legs='free', equipment=None, floor=True)
    if name in ('pushup', 'hspu', 'lsit', 'squat'):
        p['floor'] = True
    if name == 'pushup':
        ankle = Vector((0, 0.62, 0.158))
        top = WRIST_H + ARM * 0.995
        z = lerp(top, 0.19, t)
        rise = math.asin((z - ankle.z) / BODY_LINE)
        shoulder = ankle + Vector((0, -math.cos(rise), math.sin(rise))) * BODY_LINE
        top_rise = math.asin((top - ankle.z) / BODY_LINE)
        hand_y = ankle.y - math.cos(top_rise) * BODY_LINE - 0.01
        p.update(lean=90 - math.degrees(rise), anchor=('upperarm01', shoulder), neck=-8.0, head=-14.0,
                 hands=lambda s: Vector((s * (SHOULDER_X + 0.07), hand_y, WRIST_H)),
                 elbow_pole=lambda s: Vector((s * 0.55, 1.0, 0.1)), grip='flat', hand_dir=-1.0, hand_out=0.1,
                 legs='ik', feet=lambda s: Vector((s * 0.09, ankle.y, ankle.z)), knee_pole=Vector((0, 0, -1)),
                 foot_dir=Vector((0, -0.45, -0.9)), toe_dir=Vector((0, -1, -0.05)),
                 support_y=(hand_y, ankle.y))
    elif name == 'hspu':
        wrist_z = WRIST_H
        z = lerp(wrist_z + ARM * 0.99, wrist_z + 0.325, t)
        fwd = lerp(0.0, 0.135, t)             # head travels in front of the hands, onto the finger side
        p.update(lean=lerp(180.0, 166.0, t), anchor=('upperarm01', Vector((0, -fwd, z))),
                 shrug=lerp(14.0, 4.0, t), neck=lerp(0.0, 12.0, t), head=lerp(0.0, 16.0, t),
                 hands=lambda s: Vector((s * (SHOULDER_X + 0.05), 0.0, wrist_z)),
                 elbow_pole=lambda s: Vector((s * 0.5, 1.0, 0.0)), grip='flat', hand_dir=-1.0, hand_out=0.12,
                 legs='dir', thigh=90.0, shin=90.0, foot=90.0, support_y=(-0.17, 0.02))
    elif name == 'pullup':
        bar_wrist = Vector((0, 0.0, 2.30))
        grip_x = SHOULDER_X + 0.12
        reach = math.sqrt((ARM * 0.998) ** 2 - (grip_x - SHOULDER_X) ** 2)
        low = Vector((0, 0.03, bar_wrist.z - reach))
        high = Vector((0, 0.14, bar_wrist.z - 0.085))
        p.update(anchor=('upperarm01', low.lerp(high, t)), lean=lerp(0.0, -12.0, t), floor=False,
                 shrug=lerp(12.0, -4.0, t), neck=lerp(0.0, -10.0, t), head=lerp(0.0, -8.0, t),
                 hands=lambda s: Vector((s * grip_x, bar_wrist.y, bar_wrist.z)),
                 elbow_pole=lambda s: Vector((s * 1.0, -0.55, -0.2)), grip='over',
                 legs='dir', thigh=lerp(-87.0, -80.0, t), shin=lerp(-92.0, -104.0, t), foot=-60.0,
                 equipment='bar')
    elif name == 'dips':
        wz = 1.05
        top = Vector((0, -0.03, wz + ARM * 0.985))
        low = Vector((0, -0.17, wz + UPPER * 0.55 + 0.115))
        p.update(anchor=('upperarm01', top.lerp(low, t)), lean=lerp(5.0, 28.0, t), floor=False,
                 neck=-6.0, head=-8.0,
                 hands=lambda s: Vector((s * (SHOULDER_X + 0.08), 0.0, wz)),
                 elbow_pole=lambda s: Vector((s * 0.35, 1.0, 0.15)), grip='neutral',
                 legs='dir', thigh=-84.0, shin=-150.0, foot=-120.0, equipment='parallel')
    elif name == 'squat':
        stand = ANKLE_H + SHIN + THIGH - 0.004
        hip = Vector((0, lerp(0.0, 0.24, t), lerp(stand, ANKLE_H + 0.37, t)))
        p.update(anchor=('upperleg01', hip), lean=lerp(2.0, 40.0, t), neck=lerp(0.0, -14.0, t), head=lerp(0.0, -16.0, t),
                 hands='forward', arm_deg=lerp(-86.0, -2.0, t), grip='relaxed',
                 legs='ik', feet=lambda s: Vector((s * 0.15, 0.0, ANKLE_H)),
                 knee_pole=Vector((0, -1, 0)), foot_dir=None, foot_out=0.18, support_y=(-0.17, 0.05))
    elif name == 'lsit':
        z = ARM * 0.995 + WRIST_H
        p.update(anchor=('upperarm01', Vector((0, 0.0, z))), lean=lerp(6.0, 4.0, t), shrug=-8.0,
                 neck=-4.0, head=-4.0,
                 hands=lambda s: Vector((s * (SHOULDER_X + 0.04), 0.045, WRIST_H)),
                 elbow_pole=lambda s: Vector((0, 1, 0)), grip='flat', hand_dir=-1.0, hand_out=0.2,
                 legs='dir', thigh=lerp(48.0, 2.0, t), shin=lerp(-38.0, 2.0, t), foot=-10.0,
                 support_y=(-0.09, 0.07))
    else:
        raise SystemExit('unknown move ' + name)
    return p

def pose(name, t):
    p = move_params(name, t)
    reset()
    rotate_world('root', Matrix.Rotation(math.radians(p['lean']), 3, 'X').to_quaternion())
    for n, d in p['spine'].items():
        rotate_world(n, Matrix.Rotation(math.radians(d), 3, 'X').to_quaternion())
    for side, s in (('L', 1), ('R', -1)):
        rotate_world('clavicle.' + side, Matrix.Rotation(math.radians(p['shrug']) * -s, 3, 'Y').to_quaternion())
    bone, where = p['anchor']
    rig.location = BASE + (where - centre(bone))
    update()
    for side, s in (('L', 1), ('R', -1)):
        if p['hands'] == 'forward':
            d = direction(p['arm_deg'], s * 0.04)
            aim('upperarm01.' + side, d, 'lowerarm01.' + side)
            aim('lowerarm01.' + side, d, 'wrist.' + side)
            aim('wrist.' + side, d, f'finger3-1.{side}')
        else:
            two_bone('upperarm01.' + side, 'lowerarm01.' + side, 'wrist.' + side, p['hands'](s), p['elbow_pole'](s))
        if p['grip'] == 'flat':
            hand(side, s, p)
        elif p['grip'] == 'over':
            grip(side, Vector((0, 0, 1)), Vector((s, 0, 0)), Vector((0, -1, 0)))
        elif p['grip'] == 'neutral':
            grip(side, Vector((-s * 0.25, -0.15, -1)), Vector((0, 1, 0)), Vector((-s, 0, 0)), curl=(25, 80, 140))
        if p['legs'] == 'ik':
            two_bone('upperleg01.' + side, 'lowerleg01.' + side, 'foot.' + side, p['feet'](s), p['knee_pole'])
            if p['foot_dir'] is None:
                aim('foot.' + side, Matrix.Rotation(math.radians(p.get('foot_out', 0) * 57.3 * s), 3, 'Z') @ FOOT_REST, 'toe3-1.' + side)
            else:
                aim('foot.' + side, p['foot_dir'], 'toe3-1.' + side)
                for k in range(1, 6):
                    for j in (1, 2, 3):
                        n = f'toe{k}-{j}.{side}'
                        if n in rig.pose.bones:
                            aim(n, p['toe_dir'])
        else:
            aim('upperleg01.' + side, direction(p['thigh'], -s * 0.03), 'lowerleg01.' + side)
            aim('lowerleg01.' + side, direction(p['shin'], -s * 0.03), 'foot.' + side)
            aim('foot.' + side, direction(p['foot']), 'toe3-1.' + side)
    rotate_world('neck01', Matrix.Rotation(math.radians(p['neck']), 3, 'X').to_quaternion())
    rotate_world('head', Matrix.Rotation(math.radians(p['head']), 3, 'X').to_quaternion())
    return p

def interior(a, b, c):
    return round(math.degrees((a - b).angle(c - b)), 1)

def checks(p):
    pts = mesh_points(body)
    out = {}
    for s in 'LR':
        sign = 1 if s == 'L' else -1
        sh, el, wr = head('upperarm01.' + s), head('lowerarm01.' + s), head('wrist.' + s)
        hp, kn, an = head('upperleg01.' + s), head('lowerleg01.' + s), head('foot.' + s)
        out['elbow_' + s] = interior(sh, el, wr)
        out['knee_' + s] = interior(hp, kn, an)
        if p['hands'] != 'forward':
            out['hand_error_mm_' + s] = round((wr - p['hands'](sign)).length * 1000, 1)
        if p['legs'] == 'ik':
            out['foot_error_mm_' + s] = round((an - p['feet'](sign)).length * 1000, 1)
    sh_c, hip_c, an_c = centre('upperarm01'), centre('upperleg01'), centre('foot')
    out['body_line_deg'] = interior(sh_c, hip_c, an_c)
    com = centre_of_mass()
    if p['floor']:
        out['lowest_point_mm'] = round(min(v.z for v in pts) * 1000, 1)
        for label, bone in (('hand', 'finger3-1.L'), ('foot', 'toe3-1.L')):
            c = head(bone)
            near = [v.z for v in pts if (v.x - c.x) ** 2 + (v.y - c.y) ** 2 < 0.006 and v.z < c.z + 0.08]
            out['lowest_near_' + label + '_mm'] = round(min(near) * 1000, 1) if near else None
        lo, hi = p['support_y']
        out['mass_over_support'] = bool(lo - 0.03 <= com.y <= hi + 0.03)
        out['com_y_mm'] = round(com.y * 1000)
        if MOVE == 'hspu':
            out['head_clearance_mm'] = round((min(v.z for v in pts if v.z < sh_c.z - 0.05 and abs(v.x) < 0.09)) * 1000)
    if MOVE == 'pullup':
        out['chin_above_bar_mm'] = round((tail('jaw').z if 'jaw' in rig.pose.bones else head('head').z) * 1000 - (2.30 + 0.07) * 1000)
    if MOVE == 'dips':
        out['shoulder_below_elbow_mm'] = round((head('lowerarm01.L').z - head('upperarm01.L').z) * 1000)
    return out

frames = [i / (ANIM - 1) for i in range(ANIM)] if ANIM else [float(x) for x in FRAMES.split(',')]
report = {}
for t in frames:
    p = pose(MOVE, t)
    report[f'{t:.3f}'] = checks(p)
os.makedirs(os.path.join(ROOT, 'renders', 'moves'), exist_ok=True)
with open(os.path.join(ROOT, 'renders', 'moves', MOVE + '_checks.json'), 'w') as fh:
    json.dump(report, fh, indent=1)
for k in sorted(report)[:1] + sorted(report)[-1:]:
    print(MOVE, k, json.dumps(report[k]))
if CHECK_ONLY:
    sys.exit(0)

# ---------- stage: one fixed camera framing the whole range of motion ----------
exec(section('def rest_coords():', 'for o in meshes:\n    for poly'))
exec(section('def srgb(h):', 'def tune_skin():'))
reset()
shorts_proto = None
for o in meshes:
    for poly in o.data.polygons:
        poly.use_smooth = True

lo = Vector((9, 9, 9)); hi = Vector((-9, -9, -9))
for t in frames if len(frames) < 4 else (0, 0.5, 1):
    pose(MOVE, t)
    for v in mesh_points(body):
        for i in range(3):
            lo[i] = min(lo[i], v[i]); hi[i] = max(hi[i], v[i])
p0 = move_params(MOVE, 0)
steel = principled('steel', '3a403d', 0.35)
steel.node_tree.nodes['Principled BSDF'].inputs['Metallic'].default_value = 0.8

def cylinder(a, b, r=0.017):
    d = b - a
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=d.length, location=(a + b) / 2)
    o = bpy.context.object
    o.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    o.data.materials.append(steel)

if p0['equipment'] == 'bar':
    pose(MOVE, 0)
    g = (mid(head('wrist.L'), head('finger3-1.L'), 0.8))
    cylinder(Vector((-0.62, g.y - 0.017, g.z)), Vector((0.62, g.y - 0.017, g.z)))
    hi.z = max(hi.z, g.z + 0.05)
elif p0['equipment'] == 'parallel':
    for s in (1, -1):
        w = p0['hands'](s)
        x, z = w.x - s * 0.022, w.z - 0.055
        cylinder(Vector((x, -0.42, z)), Vector((x, 0.30, z)), 0.021)
        cylinder(Vector((x, -0.40, z)), Vector((x, -0.40, 0.0)), 0.018)
        cylinder(Vector((x, 0.28, z)), Vector((x, 0.28, 0.0)), 0.018)
    lo.z = 0.0
if p0['floor']:
    lo.z = min(lo.z, 0.0)

size_y, size_z = hi.y - lo.y, hi.z - lo.z
cam_data = bpy.data.cameras.new('cam'); cam_data.lens = 135
cam = bpy.data.objects.new('cam', cam_data)
scene.collection.objects.link(cam)
dist = max(size_y * 1.2, size_z * 1.72, 1.35) * cam_data.lens / cam_data.sensor_width
cy = (lo.y + hi.y) / 2
target = Vector((0, cy, (lo.z + hi.z) / 2))
elev, az = math.radians(7), math.radians({'pushup': 14, 'pullup': 38, 'dips': 24, 'squat': 28, 'lsit': 16, 'hspu': 14}[MOVE])
cam.location = target + Vector((math.cos(elev) * math.cos(az), -math.cos(elev) * math.sin(az), math.sin(elev))) * dist
cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
scene.camera = cam

def area(name, loc, energy, size, color):
    l = bpy.data.lights.new(name, 'AREA'); l.energy = energy; l.size = size; l.color = color
    o = bpy.data.objects.new(name, l); o.location = loc
    o.rotation_euler = (Vector((0, cy, target.z)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(o)

area('key', (2.0, cy - 1.7, 2.8), 90, 1.2, (1.0, 0.95, 0.90))
area('fill', (2.6, cy + 1.6, 1.0), 26, 2.2, (0.86, 0.92, 1.0))
area('rim', (-1.6, cy + 0.9, 2.2), 120, 0.8, (0.78, 0.90, 1.0))
area('rim2', (-1.4, cy - 1.8, 1.5), 55, 0.6, (1.0, 0.92, 0.82))
if p0['floor'] or p0['equipment'] == 'parallel':
    bpy.ops.mesh.primitive_plane_add(size=40, location=(0, cy, -0.001))
    bpy.context.object.is_shadow_catcher = True
world = bpy.data.worlds.new('w'); scene.world = world; world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.055, 0.062, 0.058, 1)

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

# dress once in the rest pose so the shorts follow every frame through the same skin weights
reset()
clay = principled('clay', 'a89d91', 0.72)
body.data.materials.clear(); body.data.materials.append(clay)
for poly in body.data.polygons:
    poly.material_index = 0
for o in meshes:
    if o is not body:
        o.hide_render = True
sub = body.modifiers.new('sub', 'SUBSURF'); sub.levels = 1; sub.render_levels = 2

def export_joints(path):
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
    with open(path, 'w') as fh:
        json.dump({'width': w, 'height': h, 'joints': out}, fh)

shorts = None
for i, t in enumerate(frames):
    pose(MOVE, t)
    if shorts:
        bpy.data.objects.remove(shorts, do_unlink=True)
    sub.show_viewport = False
    shorts = make_shorts()
    sub.show_viewport = True
    name = f'{MOVE}_f{i:02d}' if ANIM else f'{MOVE}_t{int(t * 100):03d}'
    export_joints(os.path.join(ROOT, 'renders', 'moves', name + '_joints.json'))
    scene.render.filepath = os.path.join(ROOT, 'renders', 'moves', name + '.png')
    bpy.ops.render.render(write_still=True)
    print('rendered', scene.render.filepath)
