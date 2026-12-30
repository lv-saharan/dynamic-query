using System;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

// Test-only interpreter for the subset of draft-07 used by dist/schema.json.
// Unknown keywords fail the runner; never silently accept a new schema dialect.
internal sealed class Schema
{
    readonly JsonNode root;
    internal Schema(JsonNode schema) { root = schema; }

    internal bool Accepts(JsonNode input)
    {
        int nodes = 0;
        return WithinBudget(input, 0, ref nodes) && Matches(input, root);
    }

    static bool WithinBudget(JsonNode x, int depth, ref int nodes)
    {
        if (x is JsonArray array)
        {
            if (array.Count > 256) return false;
            foreach (var item in array)
                if (!WithinBudget(item, depth, ref nodes)) return false;
        }
        if (x is JsonObject obj)
        {
            if (depth > 32) return false;
            foreach (var pair in obj)
            {
                if (depth == 0 && pair.Key == "values") continue; // checked as scalars by schema
                if (pair.Key is "op" or "and" or "or" or "not" or "exists")
                    if (++nodes > 256) return false;
                if (!WithinBudget(pair.Value, depth+1, ref nodes)) return false;
            }
        }
        return true;
    }

    static bool HasType(JsonNode x, JsonNode type)
    {
        if (type is JsonArray types) return types.Any(t=>HasType(x,t));
        var kind=x?.GetValueKind() ?? JsonValueKind.Null;
        switch ((string)type)
        {
            case "object": return x is JsonObject;
            case "array": return x is JsonArray;
            case "null": return x == null;
            case "string": return kind == JsonValueKind.String;
            case "boolean": return kind is JsonValueKind.True or JsonValueKind.False;
            case "number": return kind == JsonValueKind.Number && double.IsFinite((double)x);
            case "integer": return kind == JsonValueKind.Number && (double)x % 1 == 0;
            default: throw new NotSupportedException(type.ToString());
        }
    }

    bool Matches(JsonNode x, JsonNode spec)
    {
        foreach (var rule in spec.AsObject())
        {
            var v=rule.Value;
            switch (rule.Key)
            {
                case "$schema": case "definitions": break;
                case "$ref":
                    if (!Matches(x,root["definitions"][((string)v).Split('/').Last()])) return false;
                    break;
                case "type": if (!HasType(x,v)) return false; break;
                case "const": if (!JsonNode.DeepEquals(x,v)) return false; break;
                case "enum": if (!v.AsArray().Any(i=>JsonNode.DeepEquals(i,x))) return false; break;
                case "anyOf": if (!v.AsArray().Any(i=>Matches(x,i))) return false; break;
                case "pattern": if (x?.GetValueKind()==JsonValueKind.String && !Regex.IsMatch((string)x,((string)v).Replace("$",@"\z"))) return false; break;
                case "minimum": if ((double)x < (double)v) return false; break;
                case "maximum": if ((double)x > (double)v) return false; break;
                case "minItems": if (x.AsArray().Count < (int)v) return false; break;
                case "maxItems": if (x.AsArray().Count > (int)v) return false; break;
                case "items": if (!x.AsArray().All(i=>Matches(i,v))) return false; break;
                case "minProperties": if (x.AsObject().Count < (int)v) return false; break;
                case "propertyNames": if (!x.AsObject().All(p=>Matches(JsonValue.Create(p.Key),v))) return false; break;
                case "required": if (!v.AsArray().All(k=>x.AsObject().ContainsKey((string)k))) return false; break;
                case "properties":
                    foreach(var p in v.AsObject())
                        if(x.AsObject().ContainsKey(p.Key) && !Matches(x[p.Key],p.Value)) return false;
                    break;
                case "additionalProperties":
                    foreach(var p in x.AsObject())
                        if(spec["properties"]?.AsObject().ContainsKey(p.Key)!=true &&
                          (v is JsonObject ? !Matches(p.Value,v) : !(bool)v)) return false;
                    break;
                default: throw new NotSupportedException(rule.Key);
            }
        }
        return true;
    }
}
