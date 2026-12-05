"""平久保崎の細かい標高（app/engine/cape-data.ts）を作る。

使い方: python3 scripts/build-cape.py <dem5b タイルのフォルダ>
  タイル: 国土地理院 標高タイル dem5b_png（ズーム 15）の x = 27698〜27700, y = 14070〜14072
  （例: curl -o 15_27699_14071.png https://cyberjapandata.gsi.go.jp/xyz/dem5b_png/15/27699/14071.png）
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gsi_dem import Dem, patch_ts

with open(os.path.join(os.path.dirname(__file__), '../app/engine/cape-data.ts'), 'w') as f:
    f.write('// scripts/build-cape.py が生成。手で編集しない。\n// 標高: 国土地理院 標高タイル（DEM5B）を加工\n')
    f.write(patch_ts('CAPE', '平久保崎の標高格子（灯台のまわり 1.1 km × 0.9 km）', Dem(sys.argv[1]), -16600, 29650, 5, 221, 181))
