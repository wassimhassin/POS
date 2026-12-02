using Pos.Core.Gateway;
using Pos.Core.Printing;

namespace Pos.Core.Tests;

/// <summary>Phase 2.4A (doc 22): the gateway's checkout arithmetic (integer millimes) and the settled receipt.</summary>
public sealed class CheckoutMathTests
{
    [Theory]
    [InlineData(15_500, 10_000, 1_550)] // 10 %
    [InlineData(15_500, 12_500, 1_938)] // 12,5 % = 1 937,5 → half away from zero
    [InlineData(3, 50_000, 2)] // 1,5 → 2
    [InlineData(999_999_999, 99_999, 999_989_999)]
    public void Percentage_discounts_round_half_away_from_zero(long gross, long thousandthsOfPercent, long expected) =>
        Assert.Equal(expected, CheckoutMath.DiscountAmount(gross, DiscountKinds.Percent, thousandthsOfPercent));

    [Fact]
    public void Fixed_discounts_are_the_amount() => Assert.Equal(2_000, CheckoutMath.DiscountAmount(15_500, DiscountKinds.Amount, 2_000));

    [Fact]
    public void Equal_parts_add_up_to_the_millime()
    {
        var parts = CheckoutMath.EqualParts(19_000, 3);
        Assert.Equal([6_334L, 6_333, 6_333], parts);
        Assert.Equal(19_000, parts.Sum());
    }

    [Fact]
    public void The_last_unpaid_part_absorbs_the_remaining_due()
    {
        // First part paid; a 1 millime difference left on the due (e.g. after a partial custom payment) lands on the last unpaid part.
        Assert.Equal([6_334L, 6_333, 6_332], CheckoutMath.EqualPartAmounts(19_000, 3, new HashSet<int> { 0 }, 12_665));
        Assert.Equal([6_334L, 6_333, 6_333], CheckoutMath.EqualPartAmounts(19_000, 3, new HashSet<int> { 0, 2 }, 6_333));
    }

    [Fact]
    public void Items_share_the_discount_pro_rata_and_the_full_selection_settles()
    {
        Assert.Equal(2_250, CheckoutMath.ItemsAmount(2_500, false, 15_500, 13_950, 13_950));
        Assert.Equal(13_950, CheckoutMath.ItemsAmount(15_500, true, 15_500, 13_950, 13_950));
        Assert.Equal(1_000, CheckoutMath.ItemsAmount(2_500, false, 15_500, 13_950, 1_000));
    }

    [Fact]
    public void Settled_receipt_shows_discount_payments_change_and_server()
    {
        var items = new[] { new TicketItem("Cappuccino", 2, 4_500, 9_000), new TicketItem("Croissant", 1, 2_000, 2_000) };
        var settlement = new TicketSettlement(11_000, "Remise 10 % · Fidélité", 1_100,
            [new TicketPayment("Carte bancaire · Part 1 sur 2", 4_950), new TicketPayment("Espèces · reçu 5,000", 4_950)], 50, 0, "Amira", "Table 4");
        var source = new TicketSource(TicketLayout.ReceiptKind, "007", new DateTimeOffset(2026, 12, 2, 12, 0, 0, TimeSpan.Zero), null, items, 3, 9_900, "TND", settlement);

        var text = TicketRenderer.ToText(TicketLayout.Build(source, 80, 0, TimeZoneInfo.Utc), 80);

        Assert.Contains("Table 4", text, StringComparison.Ordinal);
        Assert.Contains("Sous-total", text, StringComparison.Ordinal);
        Assert.Contains("11,000", text, StringComparison.Ordinal);
        Assert.Contains("Remise 10 % · Fidélité", text, StringComparison.Ordinal);
        Assert.Contains("-1,100", text, StringComparison.Ordinal);
        Assert.Contains("9,900", text, StringComparison.Ordinal);
        Assert.Contains("Carte bancaire · Part 1 sur 2", text, StringComparison.Ordinal);
        Assert.Contains("Espèces · reçu 5,000", text, StringComparison.Ordinal);
        Assert.Contains("Rendu", text, StringComparison.Ordinal);
        Assert.Contains("Servi par Amira", text, StringComparison.Ordinal);
    }
}
