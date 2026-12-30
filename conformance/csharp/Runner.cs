using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;

public static class Runner
{
    static void Check(JsonNode actual,JsonNode expected,string label)
    {
        if(Reference.Compare(actual,expected)!=0)
            throw new Exception(label+": expected "+expected+", got "+actual);
    }

    static void Test(Schema schema,JsonObject test)
    {
        var input=test["input"];
        var original=input?.DeepClone();
        var options=test.ContainsKey("options")?test["options"]:new JsonObject();
        JsonNode report;
        try { report=new Reference(schema,options).Run(input); }
        catch(ArgumentException e) when (test["error"]!=null && e.Message==(string)test["error"]) { return; }
        if(test["error"]!=null)throw new Exception("Expected "+test["error"]);
        Check(input,original,"input changed");
        Check(report["query"],test["expected"],"result");
        if(test["report"] is JsonObject wanted)
            foreach(var entry in wanted)
            {
                if(!report.AsObject().ContainsKey(entry.Key))throw new Exception("Missing report property "+entry.Key);
                Check(report[entry.Key],entry.Value,entry.Key);
            }
        int removed=report["changes"].AsArray().Sum(c=>(int)c["removedNodes"]);
        if((int)report["beforeNodes"]-(int)report["afterNodes"]!=removed)throw new Exception("invalid node counts");
        var again=new Reference(schema,options).Run(report["query"]);
        Check(again["query"],report["query"],"idempotence");
        if(again["changes"].AsArray().Count!=0)throw new Exception("non-empty second trace");
    }

    public static string Run(string root)
    {
        var schema=new Schema(JsonNode.Parse(File.ReadAllText(Path.Combine(root,"dist","schema.json"))));
        var ids=new HashSet<string>();
        foreach(string file in Directory.GetFiles(Path.Combine(root,"conformance","normalization"),"*.json"))
        {
            var cases=JsonNode.Parse(File.ReadAllText(file),documentOptions:new JsonDocumentOptions{MaxDepth=128}).AsArray();
            foreach(var test in cases)
            {
                string id=(string)test["id"];
                if(string.IsNullOrEmpty(id)||!ids.Add(id))throw new Exception("Missing or duplicate id "+id);
                try { Test(schema,test.AsObject()); }
                catch(Exception e){ throw new Exception(id+": "+e.Message,e); }
            }
        }
        if(ids.Count==0)throw new Exception("Missing shared cases");
        return "C# DQ-N 1.0: "+ids.Count+" passed";
    }
    public static void Main(string[] args) => Console.WriteLine(Run(Directory.GetCurrentDirectory()));
}
