using Xunit;

namespace TestLib.Lane.Tests;

public class LaneTests
{
    [Fact]
    public void Adds() => Assert.Equal(4, Calculator.Add(2, 2));

    // Fails when LANE_FAIL=1, so a self-test can prove a failing lane fails the run.
    [Fact]
    public void Fails_only_when_asked() => Assert.NotEqual("1", Environment.GetEnvironmentVariable("LANE_FAIL"));
}

public class SecondLaneTests
{
    [Fact]
    public void Adds_more() => Assert.Equal(8, Calculator.Add(5, 3));
}
