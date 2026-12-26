// STEP を速く読むための追加の入口。occt-import-js と OCCT のソースは変えず、このファイルだけを足してビルドする。
// ライセンスは occt-import-js と同じ LGPL-2.1（occt/README.md を参照）。
//
// OpenStep  … 解析して形状に変換し、最上位の形状ごとの外形を返す（分割精度は全体の外形で決まるため、先に求める）
// MeshStep  … 外形を受け取って三角形に分け、型付き配列で返す
//
// ReadFile と同じ結果を返す。違いは次のとおり。
// - 面や立体の色・名前は表で引く（XCAFDoc_ShapeTool::Search は、呼ぶたびに全部品を調べる）
// - 頂点は1つずつ JS へ渡さず、WASM のメモリからまとめて複製する
// - 使わない情報（寸法・公差、材料、レイヤー、検証値、ビュー）は読まない
#ifdef EMSCRIPTEN

#include "importer-step.hpp"
#include "importer-utils.hpp"

#include <BRepBndLib.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <NCollection_DataMap.hxx>
#include <Quantity_Color.hxx>
#include <STEPCAFControl_Reader.hxx>
#include <TDF_ChildIterator.hxx>
#include <TDF_LabelSequence.hxx>
#include <TDataStd_Name.hxx>
#include <TNaming_NamedShape.hxx>
#include <TNaming_Tool.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_ShapeMapHasher.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Face.hxx>
#include <TopoDS_Iterator.hxx>
#include <UnitsMethods.hxx>
#include <XCAFDoc_DocumentTool.hxx>

#include <emscripten/bind.h>

#include <memory>
#include <vector>

using emscripten::val;
using ShapeLabels = NCollection_DataMap<TopoDS_Shape, TDF_Label, TopTools_ShapeMapHasher>;

static std::string NameOf (const TDF_Label& label)
{
    if (XCAFDoc_ShapeTool::IsReference (label)) {
        TDF_Label referred;
        XCAFDoc_ShapeTool::GetReferredShape (label, referred);
        return NameOf (referred);
    }
    Handle (TDataStd_Name) attribute;
    if (!label.FindAttribute (TDataStd_Name::GetID (), attribute)) {
        return std::string ();
    }
    const TCollection_ExtendedString& text = attribute->Get ();
    std::vector<char> buffer (text.LengthOfCString () + 1);
    char* begin = buffer.data ();
    text.ToUTF8CString (begin);
    return std::string (begin, text.LengthOfCString ());
}

template <typename T>
static val ToJs (const std::vector<T>& data)
{
    // slice で JS 側のメモリへ複製する（WASM のメモリは次の読込で書き換わる）
    return val (emscripten::typed_memory_view (data.size (), data.data ())).template call<val> ("slice");
}

// ReadFile は1つの部品の中を「立体、シェル、ばらの面」の順に並べる。呼び出し側で kind の順に並べ替える
enum BodyKind { Solid = 0, Shell = 1, LooseFaces = 2 };

class StepSession
{
public:
    val Open (const val& buffer)
    {
        val result (val::object ());
        document = new TDocStd_Document ("XmlXCAF");
        XCAFDoc_DocumentTool::SetLengthUnit (document, 1.0, UnitsMethods_LengthUnit_Millimeter);
        bool ok = Transfer (emscripten::convertJSArrayToNumberVector<std::uint8_t> (buffer));
        if (ok) {
            shapeTool = XCAFDoc_DocumentTool::ShapeTool (document->Main ());
            colorTool = XCAFDoc_DocumentTool::ColorTool (document->Main ());
            TDF_LabelSequence labels;
            shapeTool->GetFreeShapes (labels);
            ok = !labels.IsEmpty ();
        }
        result.set ("success", ok);
        if (!ok) {
            return result;
        }
        std::vector<double> boxes;
        for (TDF_ChildIterator it (shapeTool->Label ()); it.More (); it.Next ()) {
            if (!IsFreeShape (it.Value ())) {
                continue;
            }
            roots.push_back (it.Value ());
            Bnd_Box box;
            BRepBndLib::Add (XCAFDoc_ShapeTool::GetShape (it.Value ()), box, false);
            double v[8] = { 0, 0, 0, 0, 0, 0, 0, 0 };
            if (!box.IsVoid ()) {
                v[0] = 1;
                v[1] = box.GetGap ();
                box.SetGap (0);
                box.Get (v[2], v[3], v[4], v[5], v[6], v[7]);
            }
            boxes.insert (boxes.end (), v, v + 8);
        }
        result.set ("boxes", ToJs (boxes));
        return result;
    }

    val Mesh (const val& boxesVal, double ratio, double angle)
    {
        const std::vector<double> boxes = emscripten::convertJSArrayToNumberVector<double> (boxesVal);
        BuildLookup ();
        val children (val::array ());
        int childCount = 0;
        for (size_t i = 0; i < roots.size (); i++) {
            const double* v = &boxes[i * 8];
            if (v[0] == 0) {
                continue;
            }
            Triangulate (XCAFDoc_ShapeTool::GetShape (roots[i]), v, ratio, angle);
            children.set (childCount++, WriteNode (roots[i]));
        }
        val root (val::object ());
        root.set ("name", std::string ());
        root.set ("meshes", val::array ());
        root.set ("children", children);
        val result (val::object ());
        result.set ("success", true);
        result.set ("root", root);
        result.set ("meshes", meshes);
        return result;
    }

private:
    bool Transfer (const std::vector<std::uint8_t>& content)
    {
        STEPCAFControl_Reader reader;
        reader.SetColorMode (true);
        reader.SetNameMode (true);
        reader.SetLayerMode (false);
        reader.SetPropsMode (false);
        reader.SetGDTMode (false);
        reader.SetMatMode (false);
        reader.SetViewMode (false);
        VectorBuffer inputBuffer (content);
        std::istream stream (&inputBuffer);
        return reader.ChangeReader ().ReadStream ("stp", stream) == IFSelect_RetDone && reader.Transfer (document);
    }

    bool IsFreeShape (const TDF_Label& label) const
    {
        TopoDS_Shape shape;
        return XCAFDoc_ShapeTool::GetShape (label, shape) && XCAFDoc_ShapeTool::IsFree (label);
    }

    // importer-utils.cpp の TriangulateShape と同じ計算。外形だけを受け取った値にする
    static void Triangulate (const TopoDS_Shape& shape, const double* v, double ratio, double angle)
    {
        Bnd_Box box;
        box.Update (v[2], v[3], v[4], v[5], v[6], v[7]);
        box.SetGap (v[1]);
        double xMin, yMin, zMin, xMax, yMax, zMax;
        box.Get (xMin, yMin, zMin, xMax, yMax, zMax);
        double deflection = ((xMax - xMin) + (yMax - yMin) + (zMax - zMin)) / 3.0 * ratio;
        if (deflection < Precision::Confusion ()) {
            deflection = UnitsMethods::GetLengthUnitScale (UnitsMethods_LengthUnit_Millimeter, UnitsMethods_LengthUnit_Millimeter);
        }
        BRepMesh_IncrementalMesh mesh (shape, deflection, Standard_False, angle);
    }

    static void Bind (ShapeLabels& map, const TopoDS_Shape& shape, const TDF_Label& label)
    {
        if (!shape.IsNull () && !map.IsBound (shape)) {
            map.Bind (shape, label);
        }
    }

    // XCAFDoc_ShapeTool::Search が線形に探す3つの対象を、先に表にしておく
    void BuildLookup ()
    {
        for (TDF_ChildIterator it (shapeTool->Label ()); it.More (); it.Next ()) {
            const TDF_Label label = it.Value ();
            Handle (TNaming_NamedShape) named;
            if (label.FindAttribute (TNaming_NamedShape::GetID (), named)) {
                Bind (topLevel, TNaming_Tool::GetShape (named), label);
            }
            if (XCAFDoc_ShapeTool::IsAssembly (label)) {
                TDF_LabelSequence comps;
                XCAFDoc_ShapeTool::GetComponents (label, comps);
                for (TDF_LabelSequence::Iterator c (comps); c.More (); c.Next ()) {
                    Bind (components, XCAFDoc_ShapeTool::GetShape (c.Value ()), c.Value ());
                }
            }
            if (XCAFDoc_ShapeTool::IsSimpleShape (label)) {
                const TopoDS_Shape shape = XCAFDoc_ShapeTool::GetShape (label);
                Bind (owners, shape, label);
                for (TopAbs_ShapeEnum type : { TopAbs_SOLID, TopAbs_SHELL, TopAbs_FACE }) {
                    for (TopExp_Explorer ex (shape, type); ex.More (); ex.Next ()) {
                        Bind (owners, ex.Current (), label);
                    }
                }
            }
        }
    }

    bool FindTopLevel (const TopoDS_Shape& shape, TDF_Label& label) const
    {
        if (!TNaming_Tool::HasLabel (shapeTool->Label (), shape)) {
            return false;
        }
        int unused = 0;
        label = TNaming_Tool::Label (shapeTool->Label (), shape, unused);
        return shapeTool->IsTopLevel (label) || topLevel.Find (shape, label);
    }

    // XCAFDoc_ShapeTool::Search と同じ順に探す。見つからない面にラベルを作る処理は、色も名前も付かないため省く
    bool Search (const TopoDS_Shape& shape, TDF_Label& label) const
    {
        if (!shape.Location ().IsIdentity ()) {
            if (FindTopLevel (shape, label) || components.Find (shape, label)) {
                return true;
            }
        }
        if (FindTopLevel (shape.Located (TopLoc_Location ()), label)) {
            return true;
        }
        TDF_Label owner;
        return owners.Find (shape, owner) && shapeTool->FindSubShape (owner, shape, label);
    }

    bool LabelColor (const TDF_Label& label, double* rgb) const
    {
        Quantity_Color color;
        for (XCAFDoc_ColorType type : { XCAFDoc_ColorSurf, XCAFDoc_ColorCurv, XCAFDoc_ColorGen }) {
            if (colorTool->GetColor (label, type, color)) {
                rgb[0] = color.Red ();
                rgb[1] = color.Green ();
                rgb[2] = color.Blue ();
                return true;
            }
        }
        if (XCAFDoc_ShapeTool::IsReference (label)) {
            TDF_Label referred;
            XCAFDoc_ShapeTool::GetReferredShape (label, referred);
            return LabelColor (referred, rgb);
        }
        return false;
    }

    bool ShapeColor (const TopoDS_Shape& shape, double* rgb) const
    {
        TDF_Label label;
        return Search (shape, label) && LabelColor (label, rgb);
    }

    // importer-xcaf.cpp の XcafNode::IsMeshNode と同じ判定
    bool IsMeshNode (const TDF_Label& label) const
    {
        bool hasFreeChild = false;
        for (TDF_ChildIterator it (label); it.More (); it.Next ()) {
            if (shapeTool->IsSubShape (it.Value ())) {
                return true;
            }
            hasFreeChild = hasFreeChild || IsFreeShape (it.Value ());
        }
        return !hasFreeChild;
    }

    val WriteNode (const TDF_Label& label)
    {
        val node (val::object ());
        node.set ("name", NameOf (label));
        val meshIds (val::array ());
        val children (val::array ());
        if (IsMeshNode (label)) {
            const int first = meshCount;
            const TopoDS_Shape shape = XCAFDoc_ShapeTool::GetShape (label);
            WriteBodies (shape);
            if (TopExp_Explorer (shape, TopAbs_FACE, TopAbs_SHELL).More ()) {
                WriteMesh (shape, TopAbs_SHELL, LooseFaces);
            }
            for (int i = first; i < meshCount; i++) {
                meshIds.set (i - first, i);
            }
        } else {
            int count = 0;
            for (TDF_ChildIterator it (label); it.More (); it.Next ()) {
                if (IsFreeShape (it.Value ())) {
                    children.set (count++, WriteNode (it.Value ()));
                }
            }
        }
        node.set ("meshes", meshIds);
        node.set ("children", children);
        return node;
    }

    // 立体と、立体に含まれないシェルを、形状の中の並び順に書き出す
    void WriteBodies (const TopoDS_Shape& shape)
    {
        if (shape.ShapeType () == TopAbs_SOLID) {
            WriteMesh (shape, TopAbs_SHAPE, Solid);
        } else if (shape.ShapeType () == TopAbs_SHELL) {
            WriteMesh (shape, TopAbs_SHAPE, Shell);
        } else if (shape.ShapeType () < TopAbs_SOLID) {
            for (TopoDS_Iterator it (shape); it.More (); it.Next ()) {
                WriteBodies (it.Value ());
            }
        }
    }

    // avoid：この種類に含まれる面を除く（TopAbs_SHAPE なら除かない）
    void WriteMesh (const TopoDS_Shape& shape, TopAbs_ShapeEnum avoid, BodyKind kind)
    {
        position.clear ();
        normal.clear ();
        index.clear ();
        faceRanges.clear ();
        faceColors.clear ();
        bool hasFaceColor = false;
        for (TopExp_Explorer ex (shape, TopAbs_FACE, avoid); ex.More (); ex.Next ()) {
            const TopoDS_Face& face = TopoDS::Face (ex.Current ());
            const uint32_t firstTriangle = index.size () / 3;
            WriteFace (face);
            double rgb[3] = { -1, -1, -1 };
            hasFaceColor = ShapeColor (face, rgb) || hasFaceColor;
            faceRanges.push_back (firstTriangle);
            faceRanges.push_back (index.size () / 3);
            faceColors.insert (faceColors.end (), rgb, rgb + 3);
        }

        val mesh (val::object ());
        TDF_Label label;
        const bool found = kind != LooseFaces && Search (shape, label);
        mesh.set ("kind", (int) kind);
        mesh.set ("name", found ? NameOf (label) : std::string ());
        double rgb[3];
        if (found && LabelColor (label, rgb)) {
            val color (val::array ());
            for (int i = 0; i < 3; i++) {
                color.set (i, rgb[i]);
            }
            mesh.set ("color", color);
        }
        mesh.set ("position", ToJs (position));
        mesh.set ("normal", ToJs (normal));
        mesh.set ("index", ToJs (index));
        if (hasFaceColor) {
            mesh.set ("faceRanges", ToJs (faceRanges));
            mesh.set ("faceColors", ToJs (faceColors));
        }
        meshes.set (meshCount++, mesh);
    }

    void WriteFace (const TopoDS_Face& face)
    {
        TopLoc_Location location;
        const Handle (Poly_Triangulation) triangulation = BRep_Tool::Triangulation (face, location);
        if (triangulation.IsNull () || triangulation->NbNodes () == 0 || triangulation->NbTriangles () == 0) {
            return;
        }
        if (!triangulation->HasNormals ()) {
            triangulation->ComputeNormals ();
        }
        const bool reversed = face.Orientation () == TopAbs_REVERSED;
        const gp_Trsf trsf = location.Transformation ();
        const uint32_t offset = position.size () / 3;
        const int nodes = triangulation->NbNodes ();
        for (int i = 1; i <= nodes; i++) {
            const gp_Pnt p = triangulation->Node (i).Transformed (trsf);
            position.push_back ((float) p.X ());
            position.push_back ((float) p.Y ());
            position.push_back ((float) p.Z ());
            const gp_Dir n = triangulation->Normal (i).Transformed (trsf);
            const double sign = reversed ? -1 : 1;
            normal.push_back ((float) (sign * n.X ()));
            normal.push_back ((float) (sign * n.Y ()));
            normal.push_back ((float) (sign * n.Z ()));
        }
        const int triangles = triangulation->NbTriangles ();
        for (int i = 1; i <= triangles; i++) {
            const Poly_Triangle& t = triangulation->Triangle (i);
            index.push_back (offset + t (1) - 1);
            index.push_back (offset + t (reversed ? 3 : 2) - 1);
            index.push_back (offset + t (reversed ? 2 : 3) - 1);
        }
    }

    Handle (TDocStd_Document) document;
    Handle (XCAFDoc_ShapeTool) shapeTool;
    Handle (XCAFDoc_ColorTool) colorTool;
    std::vector<TDF_Label> roots;
    ShapeLabels topLevel;   // 最上位の形状
    ShapeLabels components; // 組立の中の配置
    ShapeLabels owners;     // 立体・シェル・面 → それを含む部品
    val meshes = val::array ();
    int meshCount = 0;
    std::vector<float> position, normal;
    std::vector<uint32_t> index, faceRanges;
    std::vector<double> faceColors;
};

// 1つの WASM で読むのは1ファイルだけとし、読み終えたら WASM ごと捨てる。
// 大量の小さな部品を1つずつ解放する時間を省くため、あえて解放しない。
static StepSession* session = nullptr;

static val OpenStep (const val& buffer)
{
    session = new StepSession ();
    return session->Open (buffer);
}

static val MeshStep (const val& boxes, double ratio, double angle)
{
    return session->Mesh (boxes, ratio, angle);
}

EMSCRIPTEN_BINDINGS (step_session)
{
    emscripten::function ("OpenStep", &OpenStep);
    emscripten::function ("MeshStep", &MeshStep);
}

#endif
