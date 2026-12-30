using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;

// Independent reference implementation for DQ-N 1.0 conformance, not a server SDK.
internal sealed class Reference
{
    readonly JsonArray changes = new JsonArray();
    readonly bool flatten, single, cancel, distinct, sort;
    readonly string profile;
    readonly Schema schema;
    bool weighted;

    internal Reference(Schema schema, JsonNode options)
    {
        this.schema = schema;
        if (!(options is JsonObject opts)) throw new ArgumentException("INVALID_OPTIONS");
        profile = opts.ContainsKey("profile") ? opts["profile"]?.ToString() : opts.Count==0 ? "standard" : "custom";
        if (profile is not ("standard" or "canonical" or "custom")) throw new ArgumentException("INVALID_OPTIONS");
        foreach (var p in opts)
        {
            if (p.Key=="profile") continue;
            if (profile!="custom" || p.Key is not ("flattenLogicalGroups" or "removeSingleGroups" or
                "removeDoubleNegation" or "deduplicate" or "sortLogicalGroups") ||
                p.Value?.GetValueKind() is not (JsonValueKind.True or JsonValueKind.False))
                throw new ArgumentException("INVALID_OPTIONS");
        }
        flatten=(bool?)opts["flattenLogicalGroups"]??true;
        single=(bool?)opts["removeSingleGroups"]??true;
        cancel=(bool?)opts["removeDoubleNegation"]??true;
        distinct=(bool?)opts["deduplicate"]??profile=="canonical";
        sort=(bool?)opts["sortLogicalGroups"]??profile=="canonical";
    }

    static int Rank(JsonNode x) => x?.GetValueKind() switch
    {
        JsonValueKind.True or JsonValueKind.False => 1,
        JsonValueKind.Number => 2,
        JsonValueKind.String => 3,
        JsonValueKind.Array => 4,
        JsonValueKind.Object => 5,
        _ => 0
    };

    static double Number(JsonNode x) => x.AsValue().TryGetValue<int>(out var i) ? i : (double)x;

    internal static int Compare(JsonNode x, JsonNode y)
    {
        int diff=Rank(x)-Rank(y);
        if (diff!=0) return diff;
        switch(Rank(x))
        {
            case 0: return 0;
            case 1: return ((bool)x).CompareTo((bool)y);
            case 2: return Number(x).CompareTo(Number(y));
            case 3: return String.CompareOrdinal((string)x,(string)y);
            case 4:
                int n=Math.Min(x.AsArray().Count,y.AsArray().Count);
                for(int i=0;i<n;i++){
                    diff=Compare(x[i],y[i]); if(diff!=0)return diff;
                }
                return x.AsArray().Count-y.AsArray().Count;
            default:
                var a=x.AsObject().OrderBy(p=>p.Key,StringComparer.Ordinal).ToArray();
                var b=y.AsObject().OrderBy(p=>p.Key,StringComparer.Ordinal).ToArray();
                for(int i=0;i<Math.Min(a.Length,b.Length);i++){
                    diff=String.CompareOrdinal(a[i].Key,b[i].Key);
                    if(diff!=0)return diff;
                    diff=Compare(a[i].Value,b[i].Value);
                    if(diff!=0)return diff;
                }
                return a.Length-b.Length;
        }
    }

    int Size(JsonNode node)
    {
        if(node==null) return 0;
        if(node["operation"]!=null)return Size(node["where"])+Size(node["having"]);
        if(node["boost"]!=null)weighted=true;
        if(node["and"] is JsonArray a) return 1+a.Sum(Size);
        if(node["or"] is JsonArray b) return 1+b.Sum(Size);
        return 1+Size(node["not"]??node["exists"]);
    }

    void Event(int id,string path,int removed)
    {
        changes.Add(new JsonObject {["rule"]="DQ-N00"+id,["path"]=path,["removedNodes"]=removed});
    }

    void Rewrite(JsonNode query,string path)
    {
        foreach(string slot in new[]{"where","having"})
            if(query[slot]!=null) query[slot]=Expr(query[slot],path+"."+slot);
    }

    JsonNode Expr(JsonNode node,string path)
    {
        if(node["field"]!=null)return node.DeepClone();
        if(node["exists"]!=null)
        {
            var copy=node.DeepClone();
            Rewrite(copy["exists"],path+".exists");
            return copy;
        }
        if(node["not"]!=null)
        {
            var child=Expr(node["not"],path+".not");
            if(cancel && child["not"]!=null)
            {
                Event(4,path,2);
                return child["not"].DeepClone();
            }
            return new JsonObject {["not"]=child};
        }
        string op=node["and"]!=null?"and":"or";
        var group=node[op].AsArray();
        var items=new List<JsonNode>();
        int opened=0;
        for(int i=0;i<group.Count;i++)
        {
            var child=Expr(group[i],path+"."+op+"["+i+"]");
            if(flatten && child[op] is JsonArray nested)
            {
                opened++;
                items.AddRange(nested.Select(n=>n.DeepClone()));
            }
            else items.Add(child);
        }
        if(opened>0)Event(op=="and"?1:2,path,opened);
        if(distinct)
        {
            int removed=0;
            var unique=new List<JsonNode>();
            foreach(var item in items)
                if(unique.Any(i=>Compare(i,item)==0))removed+=Size(item);
                else unique.Add(item);
            if(removed>0)Event(5,path,removed);
            items=unique;
        }
        if(sort)
        {
            var ordered=items.OrderBy(i=>i,Comparer<JsonNode>.Create(Compare)).ToList();
            if(!items.SequenceEqual(ordered))Event(6,path,0);
            items=ordered;
        }
        if(single && items.Count==1)
        {
            Event(3,path,1);
            return items[0];
        }
        return new JsonObject{[op]=new JsonArray(items.ToArray())};
    }

    internal JsonNode Run(JsonNode input)
    {
        if(!schema.Accepts(input))throw new ArgumentException("INVALID_QUERY");
        var q=input.DeepClone();
        int before=Size(q);
        if(!weighted)Rewrite(q,"$");
        return new JsonObject{
            ["query"]=q,["beforeNodes"]=before,["afterNodes"]=Size(q),["changes"]=changes,
            ["profile"]=profile,["skipped"]=weighted?"EXPLICIT_BOOST":null
        };
    }
}
