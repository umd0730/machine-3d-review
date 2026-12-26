# warmup.step を作る。平面・円筒・円すい・面取り・丸み・自由曲面・色・2段の組立を1つずつ含む小さな STEP。
# 使い方： uv run --with cadquery --python 3.12 make_warmup.py warmup.step
import sys, cadquery as cq
a = cq.Workplane().box(40, 30, 10).edges("|Z").fillet(4).faces(">Z").workplane().hole(6).faces(">Z").edges().chamfer(0.5)
b = cq.Workplane().circle(5).workplane(offset=12).circle(3).loft().faces(">Z").workplane().sphere(2)
c = cq.Workplane().spline([(0, 0), (6, 3), (12, 0)]).lineTo(12, 8).lineTo(0, 8).close().extrude(5)
sub = cq.Assembly(name="sub").add(b, name="b", color=cq.Color(0.8, 0.2, 0.2), loc=cq.Location((0, 0, 8))).add(c, name="c", loc=cq.Location((20, 0, 0), (0, 0, 1), 30))
cq.Assembly(name="warmup").add(a, name="a", color=cq.Color(0.2, 0.4, 0.8)).add(sub, name="sub", loc=cq.Location((0, 0, 5))).save(sys.argv[1])
