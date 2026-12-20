namespace SocratesWin;

internal static class ContractHost
{
    private static int Main(string[] args)
    {
        var port = args.Length > 0 && int.TryParse(args[0], out var p) ? p : 18766;
        var root = Path.Combine(Path.GetTempPath(), "osr-contract-" + Environment.ProcessId);
        var web = Path.Combine(root, "web");
        var data = Path.Combine(root, "data");
        Directory.CreateDirectory(web);
        Directory.CreateDirectory(data);
        File.WriteAllText(Path.Combine(web, "index.html"), "<!doctype html><title>contract</title>");
        using var bridge = new BridgeServer(port, web, data);
        bridge.Start();
        Console.WriteLine($"TOKEN={bridge.LocalAppToken}");
        Console.Out.Flush();
        Thread.Sleep(Timeout.Infinite);
        return 0;
    }
}
