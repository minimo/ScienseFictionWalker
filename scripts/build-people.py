"""Microsoft Rocketbox の人物と動きを glTF に変換し public/people/ に置く。

使い方:
  /Applications/Blender.app/Contents/MacOS/Blender -b --python scripts/build-people.py -- <Rocketbox> [出力先]
    <Rocketbox>  https://github.com/microsoft/Microsoft-Rocketbox の複製（Assets/ を含む）。MIT ライセンス
    出力先        省略時は public/people
    3 番目に anim を付けると動きだけ作り直す

人物は 1 体 1 ファイル（骨組み付き、動きなし）、動きは 1 本 1 ファイル（骨組みだけ）。
Rocketbox は全員が同じ Biped の骨組みなので、動きは骨の名前で誰にでも当てられる。
テクスチャは 1024px の WebP に縮める（髪やまつ毛の透けを保つため JPEG にはしない）。
"""
import os, sys
import bpy

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
ROOT = argv[0]
OUT = argv[1] if len(argv) > 1 else os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public', 'people')
TEX = 1024

# 石垣の街に合う普段着の人を選ぶ（スーツや民族衣装は外す）
AVATARS = [
    'Male_Adult_01', 'Male_Adult_06', 'Male_Adult_08', 'Male_Adult_09', 'Male_Adult_11', 'Male_Adult_12', 'Male_Adult_14', 'Male_Adult_16',
    'Female_Adult_01', 'Female_Adult_02', 'Female_Adult_03', 'Female_Adult_08', 'Female_Adult_11', 'Female_Adult_12', 'Female_Adult_13',
    'Female_Adult_15', 'Female_Adult_17',
]
# 出力名: (Rocketbox のファイル, 前へ進む動きなら True。進む分は読み込み側で取り除く)
CLIPS = {
    'm_walk': ('all_animations_max_motextr_xy/m_walk_neutral_01', True),
    'f_walk': ('all_animations_max_motextr_xy/f_walk_neutral_01', True),
    'm_slow': ('all_animations_max_motextr_xy/m_walk_slow_01', True),
    'f_slow': ('all_animations_max_motextr_xy/f_walk_slow_01', True),
    'm_stroll': ('all_animations_max_motextr_xy/m_walk_stroll_01', True),
    'f_stroll': ('all_animations_max_motextr_xy/f_walk_stroll_01', True),
}
# 立っている人の動き（待つ・待つ 2・見回す・話す・聞く）
for s in 'mf':
    for out, src in [('idle', 'idle_neutral_01'), ('idle2', 'idle_neutral_02'), ('look', 'idle_look_around_01'), ('talk', 'gestic_talk_neutral_01'), ('listen', 'gestic_listen_neutral_01')]:
        CLIPS[s + '_' + out] = ('all_animations_max_motextr_static/' + s + '_' + src, False)


def fresh(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=path)
    # 足跡や補助の空オブジェクトは要らない
    for o in list(bpy.data.objects):
        if o.type == 'EMPTY':
            bpy.data.objects.remove(o, do_unlink=True)


def export(path, anim, step=1):
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', export_animations=anim, export_animation_mode='ACTIVE_ACTIONS',
        export_image_format='WEBP', export_image_quality=82, export_image_webp_fallback=False,
        export_yup=True, export_apply=False, export_morph=False, export_cameras=False, export_lights=False,
        export_force_sampling=True, export_frame_step=step, export_optimize_animation_size=True, export_def_bones=True,
    )
    print('->', path, os.path.getsize(path) // 1024, 'KB')


os.makedirs(os.path.join(OUT, 'anim'), exist_ok=True)

ONLY = argv[2] if len(argv) > 2 else ''  # 'anim' なら動きだけ作り直す
for name in ([] if ONLY == 'anim' else AVATARS):
    fresh(os.path.join(ROOT, 'Assets', 'Avatars', 'Adults', name, 'Export', name + '.fbx'))
    for o in bpy.data.objects:
        if o.animation_data:
            o.animation_data.action = None
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)
    # FBX の中のテクスチャの場所は作者の環境のままなので、同梱の Textures/ を指し直す。
    # 鏡面反射の強さのテクスチャは使わないので外す
    tex = os.path.join(ROOT, 'Assets', 'Avatars', 'Adults', name, 'Textures')
    for m in bpy.data.materials:
        for n in list(m.node_tree.nodes):
            if n.type == 'TEX_IMAGE' and n.image and 'specular' in n.image.filepath.lower():
                m.node_tree.nodes.remove(n)
    for img in bpy.data.images:
        img.filepath = os.path.join(tex, os.path.basename(img.filepath.replace('\\', '/')))
        img.reload()
        if 'normal' in img.filepath.lower():
            img.colorspace_settings.name = 'Non-Color'
        if img.size[0] > TEX:
            img.scale(TEX, TEX)
    export(os.path.join(OUT, name + '.glb'), False)

for out, (src, walk) in CLIPS.items():
    fresh(os.path.join(ROOT, 'Assets', 'Animations', src + '.max.fbx'))
    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    for o in list(bpy.data.objects):
        if o is not arm:
            bpy.data.objects.remove(o, do_unlink=True)
    act = arm.animation_data.action
    act.name = out
    s, e = (int(v) for v in act.frame_range)
    sc = bpy.context.scene
    sc.frame_start, sc.frame_end = s, e
    # 立ち姿の動きはゆっくりなので 2 コマに 1 コマで足りる（歩きは足が滑らないよう全コマ）
    export(os.path.join(OUT, 'anim', out + '.glb'), True, 1 if walk else 2)
