"""Create an athletic MakeHuman character with rig, skin, eyes and hair; save as .blend and print bone names."""
import os, sys, json

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ['BLENDER_USER_RESOURCES'] = os.path.join(ROOT, 'bl-user')

import bpy, addon_utils
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
addon_utils.enable('bl_ext.user_default.mpfb', default_set=True, handle_error=None)
from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.targetservice import TargetService
from bl_ext.user_default.mpfb.services.locationservice import LocationService

DATA = LocationService.get_user_data()
macro = TargetService.get_default_macro_info_dict()
macro.update({'gender': 1.0, 'age': 0.5, 'muscle': 0.92, 'weight': 0.5, 'proportions': 0.8, 'height': 0.55})
print('macro', json.dumps(macro))
base = HumanService.create_human(macro_detail_dict=macro)
rig = HumanService.add_builtin_rig(base, 'default')

def asset(*parts):
    p = os.path.join(DATA, *parts)
    if not os.path.exists(p):
        raise SystemExit('missing asset ' + p)
    return p

HumanService.add_mhclo_asset(asset('eyes', 'high-poly', 'high-poly.mhclo'), base, asset_type='Eyes', material_type='MAKESKIN', subdiv_levels=0)
HumanService.add_mhclo_asset(asset('eyebrows', 'eyebrow001', 'eyebrow001.mhclo'), base, asset_type='Eyebrows', subdiv_levels=0)
HumanService.add_mhclo_asset(asset('hair', 'short02', 'short02.mhclo'), base, asset_type='Hair', subdiv_levels=0)
HumanService.set_character_skin(asset('skins', 'young_caucasian_male', 'young_caucasian_male.mhmat'), base, skin_type='MAKESKIN', material_instances=False)

bpy.context.view_layer.update()
out = os.path.join(ROOT, 'athlete_base.blend')
bpy.ops.wm.save_as_mainfile(filepath=out)
bones = {b.name: [round(v, 3) for v in (rig.matrix_world @ b.head_local)] for b in rig.data.bones}
json.dump(bones, open(os.path.join(ROOT, 'bones.json'), 'w'), indent=0)
dg = bpy.context.evaluated_depsgraph_get()
for o in bpy.data.objects:
    if o.type == 'MESH':
        e = o.evaluated_get(dg)
        print('mesh', o.name, 'verts', len(e.data.vertices), 'mods', [m.type for m in o.modifiers])
print('bones', len(bones), 'height', round(base.dimensions.z, 3))
print(' '.join(bones))
