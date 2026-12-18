using System;
using System.Threading;
using System.Windows.Forms;

namespace SocratesWin;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();

        using var singleInstance = new Mutex(true, "SocratesReviewWindowsSingleInstance", out bool isNew);
        if (!isNew)
        {
            MessageBox.Show(
                "Neurogenesis is already running.",
                "Neurogenesis",
                MessageBoxButtons.OK,
                MessageBoxIcon.Information);
            return;
        }

        Application.Run(new MainForm());
    }
}
