"""Install MPFB + CC0 asset packs into an isolated Blender user folder and prove it loads."""
import os, sys, shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
USER = os.path.join(ROOT, 'bl-user')
os.environ['BLENDER_USER_RESOURCES'] = USER
EXT = os.path.join(USER, 'extensions', 'user_default', 'mpfb')
if not os.path.isdir(EXT):
    shutil.copytree(os.path.join(ROOT, 'x-mpfb', 'mpfb'), EXT)

import bpy
import addon_utils

mod = addon_utils.enable('bl_ext.user_default.mpfb', default_set=True, handle_error=None)
print('enabled', bool(mod), bpy.app.version_string)
from bl_ext.user_default.mpfb.services.locationservice import LocationService
data = LocationService.get_user_data()
print('user data', data)
shutil.copytree(os.path.join(ROOT, 'x-assets'), data, dirs_exist_ok=True)
print('assets', sorted(os.listdir(data)))
