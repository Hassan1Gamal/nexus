using System.Drawing;
using System.Windows.Forms;

namespace ProjectNexus.Desktop
{
    internal sealed class ObsidianColorTable : ProfessionalColorTable
    {
        private static readonly Color Bg = Color.FromArgb(18, 18, 22);
        private static readonly Color Hover = Color.FromArgb(36, 38, 48);
        private static readonly Color Border = Color.FromArgb(42, 44, 54);
        private static readonly Color Separator = Color.FromArgb(34, 36, 44);
        private static readonly Color Accent = Color.FromArgb(56, 189, 248);

        public override Color ToolStripDropDownBackground { get { return Bg; } }
        public override Color MenuBorder { get { return Border; } }
        public override Color MenuItemBorder { get { return Hover; } }
        public override Color MenuItemSelected { get { return Hover; } }
        public override Color MenuItemSelectedGradientBegin { get { return Hover; } }
        public override Color MenuItemSelectedGradientEnd { get { return Hover; } }
        public override Color MenuItemPressedGradientBegin { get { return Hover; } }
        public override Color MenuItemPressedGradientEnd { get { return Hover; } }
        public override Color ImageMarginGradientBegin { get { return Bg; } }
        public override Color ImageMarginGradientMiddle { get { return Bg; } }
        public override Color ImageMarginGradientEnd { get { return Bg; } }
        public override Color SeparatorDark { get { return Separator; } }
        public override Color SeparatorLight { get { return Separator; } }
        public override Color CheckBackground { get { return Color.FromArgb(24, 56, 72); } }
        public override Color CheckSelectedBackground { get { return Color.FromArgb(30, 74, 96); } }
        public override Color CheckPressedBackground { get { return Accent; } }
    }

    internal sealed class DarkMenuRenderer : ToolStripProfessionalRenderer
    {
        public DarkMenuRenderer() : base(new ObsidianColorTable())
        {
            RoundedEdges = false;
        }

        protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
        {
            e.TextColor = e.Item.Enabled
                ? Color.FromArgb(236, 238, 244)
                : Color.FromArgb(115, 120, 134);
            base.OnRenderItemText(e);
        }

        protected override void OnRenderArrow(ToolStripArrowRenderEventArgs e)
        {
            e.ArrowColor = Color.FromArgb(160, 166, 182);
            base.OnRenderArrow(e);
        }

        protected override void OnRenderItemCheck(ToolStripItemImageRenderEventArgs e)
        {
            Graphics g = e.Graphics;
            Rectangle r = e.ImageRectangle;
            using (Pen p = new Pen(Color.FromArgb(56, 189, 248), 2.0f))
            {
                g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                g.DrawLines(p, new Point[]
                {
                    new Point(r.Left + 3, r.Top + r.Height / 2),
                    new Point(r.Left + r.Width / 2 - 1, r.Bottom - 4),
                    new Point(r.Right - 3, r.Top + 4)
                });
            }
        }
    }
}
