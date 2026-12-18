from OCP.gp import gp_Pnt as P,gp_Ax1,gp_Dir,gp_Ax2
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox as Box,BRepPrimAPI_MakeCylinder as Cylinder,BRepPrimAPI_MakeRevol as Revol,BRepPrimAPI_MakeSphere as Sphere
from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut as Cut,BRepAlgoAPI_Fuse as Fuse
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakePolygon,BRepBuilderAPI_MakeFace
from OCP.BRep import BRep_Builder
from OCP.TopoDS import TopoDS_Compound
from OCP.STEPControl import STEPControl_Writer,STEPControl_Reader,STEPControl_AsIs
from OCP.StlAPI import StlAPI_Writer
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.TopExp import TopExp_Explorer
from OCP.TopAbs import TopAbs_SOLID
from math import pi,cos,sin
import struct,zipfile,collections,os
from OCP.BRepAlgoAPI import BRepAlgoAPI_Common
from OCP.gp import gp_Trsf,gp_Vec
from OCP.BRepBuilderAPI import BRepBuilderAPI_Transform
def cyl(r,z,h):
    return Cylinder(gp_Ax2(P(0,0,z),gp_Dir(0,0,1)),r,h).Shape()
def ring(points):
    poly=BRepBuilderAPI_MakePolygon()
    for r,h in points: poly.Add(P(r,0,h))
    poly.Close()
    return Revol(BRepBuilderAPI_MakeFace(poly.Wire()).Face(),gp_Ax1(P(),gp_Dir(0,0,1))).Shape()
def plate(top):
    s=Box(P(-50.8,-50.8,0),101.6,101.6,3.2).Shape()
    holes=[(80.98,3.97),(69.85,2.39)] if top else [(89.69,3.97),(74.61,2.39)]
    for pitch,d in holes:
        for x in [-pitch/2,pitch/2]:
            for y in [-pitch/2,pitch/2]:
                s=Cut(s,Cylinder(gp_Ax2(P(x,y,-1),gp_Dir(0,0,1)),d/2,11).Shape()).Shape()
    if top:
        return Cut(s,ring([(0,-1),(31.8,-1),(30.4,.4),(30.4,2.8),(31.8,4.2),(0,4.2)])).Shape()
    s=Cut(s,cyl(27.43,-1,11)).Shape()
    s=Fuse(s,ring([(27.43,3.2),(30,3.2),(30,7.2),(29.4,7.8),(27.43,7.8)])).Shape()
    return Fuse(s,ring([(40,3.2),(44,3.2),(43,4.8),(41,4.8)])).Shape()
parts=[plate(False),plate(True)]
tr=gp_Trsf()
tr.SetTranslation(gp_Vec(0,0,4.8))
upper=BRepBuilderAPI_Transform(parts[1],tr,True).Shape()
assert not TopExp_Explorer(BRepAlgoAPI_Common(parts[0],upper).Shape(),TopAbs_SOLID).More()
w=STEPControl_Writer()
for s in [parts[0],upper]:w.Transfer(s,STEPControl_AsIs)
w.Write('Assembly.step')
objects=[]
for i,(s,name) in enumerate(zip(parts,['01_Base','02_Rotor']),1):
    assert BRepCheck_Analyzer(s).IsValid()
    BRepMesh_IncrementalMesh(s,.012,False,.12,True)
    writer=StlAPI_Writer()
    writer.ASCIIMode=False
    f='Print/'+name+'.stl'
    assert writer.Write(s,f)
    verts={};faces=[];edges=collections.Counter()
    for t in struct.iter_unpack('<12fH',open(f,'rb').read()[84:]):
        a,b,c=[verts.setdefault(t[j:j+3],len(verts)) for j in (3,6,9)]
        faces.append((a,b,c))
        edges.update([(a,b),(b,c),(c,a)])
    assert all(n==1 and edges[y,x]==1 and x!=y for (x,y),n in edges.items())
    print(name,len(faces),[(min(v),max(v)) for v in zip(*verts)])
    vs=''.join('<vertex x="%.7f" y="%.7f" z="%.7f"/>'%p for p in verts)
    fs=''.join('<triangle v1="%d" v2="%d" v3="%d"/>'%p for p in faces)
    objects.append(f'<object id="{i}" name="{name}" type="model"><mesh><vertices>{vs}</vertices><triangles>{fs}</triangles></mesh></object>')
with zipfile.ZipFile('Both_PLA_4in.3mf','w',zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')
    z.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')
    z.writestr('3D/3dmodel.model','<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>'+''.join(objects)+'</resources><build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 72 128 0"/><item objectid="2" transform="1 0 0 0 1 0 0 0 1 184 128 0"/></build></model>')
