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
def plate(top):
    z=lambda h:8.13-h if top else h
    s=Box(P(-50.8,-50.8,min(z(0),z(1))),101.6,101.6,1).Shape()
    holes=[(80.98,3.97),(69.85,2.39)] if top else [(89.69,3.97),(74.61,2.39)]
    for pitch,d in holes:
        for x in [-pitch/2,pitch/2]:
            for y in [-pitch/2,pitch/2]:
                s=Cut(s,Cylinder(gp_Ax2(P(x,y,-1),gp_Dir(0,0,1)),d/2,11).Shape()).Shape()
    s=Cut(s,Cylinder(gp_Ax2(P(0,0,-1),gp_Dir(0,0,1)),44,11).Shape()).Shape()
    poly=BRepBuilderAPI_MakePolygon()
    for r,h in [(44,0),(42,0),(39,2),(37,0),(35,0),(33,2),(30,0),(27.43,0),(27.43,1),(30,1),(33,3),(35,1),(37,1),(39,3),(42,1),(44,1)]:
        poly.Add(P(r,0,z(h)))
    poly.Close()
    ring=Revol(BRepBuilderAPI_MakeFace(poly.Wire()).Face(),gp_Ax1(P(),gp_Dir(0,0,1))).Shape()
    return Fuse(s,ring).Shape()
def export(name,parts):
    b=BRep_Builder()
    c=TopoDS_Compound()
    b.MakeCompound(c)
    for p in parts:b.Add(c,p)
    w=STEPControl_Writer()
    w.Transfer(c,STEPControl_AsIs)
    w.Write(name+'.step')
    reader=STEPControl_Reader()
    reader.ReadFile(name+'.step')
    reader.TransferRoots()
    check=reader.OneShape()
    assert BRepCheck_Analyzer(check).IsValid()
    it=TopExp_Explorer(check,TopAbs_SOLID)
    n=0
    while it.More():n+=1;it.Next()
    assert n==len(parts)
    BRepMesh_IncrementalMesh(c,0.04,False,0.24,True)
    st=StlAPI_Writer()
    st.ASCIIMode=False
    assert st.Write(c,name+'.stl')
    print(name,n,'verified',flush=True)
plates=[plate(False),plate(True)]
balls=[Sphere(P(36*cos(a*pi/18),36*sin(a*pi/18),4.065),2.8).Shape() for a in range(36)]
export('4C_reference',plates+balls)
export('plate_89.69',[plates[0]])
export('plate_80.98',[plates[1]])
export('balls',balls)
