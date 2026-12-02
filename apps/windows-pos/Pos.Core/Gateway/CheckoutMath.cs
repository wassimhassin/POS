namespace Pos.Core.Gateway;

/// <summary>
/// Phase 2.4A (doc 22): the checkout arithmetic of the approved design, in exact integer minor units. The gateway is the
/// authority (it recomputes and checks every amount); the till uses the same rules to display what the gateway will accept.
/// Rounding is half away from zero, which for positive amounts equals the design's <c>Math.round</c>.
/// </summary>
public static class CheckoutMath
{
    /// <summary>Thousandths of a percent in 100 %.</summary>
    public const long PercentScale = 100_000;

    /// <summary>The discount amount for a gross total (pct value in thousandths of a percent; amount value in minor units).</summary>
    public static long DiscountAmount(long grossMinor, string kind, long value) => kind switch
    {
        DiscountKinds.Percent => RoundDiv((Int128)grossMinor * value, PercentScale),
        DiscountKinds.Amount => value,
        _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, "Unknown discount kind."),
    };

    /// <summary>The design's <c>payParts</c>: N parts that differ by at most one minor unit and add up exactly to the amount.</summary>
    public static long[] EqualParts(long amountMinor, int parts)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(parts, 1);
        ArgumentOutOfRangeException.ThrowIfNegative(amountMinor);
        var b = amountMinor / parts;
        var r = amountMinor - (b * parts);
        return [.. Enumerable.Range(0, parts).Select(i => b + (i < r ? 1 : 0))];
    }

    /// <summary>
    /// The design's <c>payEqual</c>: the plan's amounts, where the last unpaid part absorbs whatever the other unpaid parts
    /// leave of the remaining due (so the last part always settles the order to the minor unit).
    /// </summary>
    public static long[] EqualPartAmounts(long baseMinor, int parts, IReadOnlySet<int> paidParts, long dueMinor)
    {
        ArgumentNullException.ThrowIfNull(paidParts);
        var amounts = EqualParts(baseMinor, parts);
        var unpaid = Enumerable.Range(0, parts).Where(i => !paidParts.Contains(i)).ToList();
        if (unpaid.Count > 0)
        {
            var others = unpaid.Take(unpaid.Count - 1).Sum(i => amounts[i]);
            amounts[unpaid[^1]] = Math.Max(0, dueMinor - others);
        }

        return amounts;
    }

    /// <summary>
    /// The design's <c>coItemsAmt</c>: the selected units' gross value with the discount shared out pro rata, or the whole
    /// remaining due when the selection covers every unit still to pay.
    /// </summary>
    public static long ItemsAmount(long selectedGrossMinor, bool coversAllRemaining, long grossMinor, long netMinor, long dueMinor)
    {
        if (coversAllRemaining)
        {
            return dueMinor;
        }

        var share = grossMinor > 0 ? RoundDiv((Int128)selectedGrossMinor * netMinor, grossMinor) : selectedGrossMinor;
        return Math.Min(dueMinor, share);
    }

    private static long RoundDiv(Int128 numerator, long denominator) =>
        (long)((numerator + (denominator / 2)) / denominator); // non-negative operands: half away from zero
}
